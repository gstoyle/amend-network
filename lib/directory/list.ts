import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { track } from "@/lib/analytics/track";
import { requireRole } from "@/lib/auth/requireRole";
import type { AdminRole, SessionClaims } from "@/lib/auth/types";
import { decryptPii } from "@/lib/crypto/pii";
import { STAFF_ORGANIZATION } from "@/lib/db/program-labels";
import { withRls } from "@/lib/db/rls";
import { consumeDirectorySearch, DIRECTORY_SEARCH_TRY_LATER } from "@/lib/directory/throttle";

const QUERY_MAX = 200;
const QUERY_TOO_LONG = "Search is too long. Shorten it and try again.";

export type DirectoryCohortOption = {
  id: string;
  name: string;
  archived: boolean;
};

export type DirectoryMember = {
  id: string;
  displayName: string;
  networkLabel: string;
  /** Account with no programme. Organization is Amend and there is no DOC line. */
  staff: boolean;
  /** Cohort names the viewer is allowed to see, in name order. */
  cohortLabels: string[];
  initials: string;
  title?: string;
  docLabel?: string;
  email?: string;
};

export type DirectoryListInput = {
  q?: string;
  /** Cohort id. Values outside the viewer's programmes are ignored. */
  cohort?: string;
  clientProgramRole?: unknown;
  clientAdminRole?: unknown;
};

export type DirectoryListResult =
  | { ok: true; members: DirectoryMember[]; cohorts: DirectoryCohortOption[] }
  | { ok: false; error: string };

export type SearchableMember = {
  firstName: string;
  lastName: string;
  networkLabel: string;
  cohortLabels?: string[];
  title?: string;
  docLabel?: string;
};

type DecryptedListing = SearchableMember & {
  id: string;
  staff: boolean;
  email?: string;
  cohortIds: string[];
  cohortLabels: string[];
};

type ListingRow = {
  userId: string;
  programRole: "pathways" | "lead" | "none";
  networkId: string | null;
  firstNameEncrypted: Uint8Array;
  lastNameEncrypted: Uint8Array;
};

export function memberMatchesQuery(member: SearchableMember, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) {
    return true;
  }
  const haystacks = [
    member.firstName,
    member.lastName,
    `${member.firstName} ${member.lastName}`,
    member.networkLabel,
    ...(member.cohortLabels ?? []),
  ];
  if (member.title !== undefined) {
    haystacks.push(member.title);
  }
  if (member.docLabel !== undefined) {
    haystacks.push(member.docLabel);
  }
  return haystacks.some((field) => field.toLowerCase().includes(needle));
}

function initials(firstName: string, lastName: string): string {
  const first = firstName.trim().charAt(0);
  const last = lastName.trim().charAt(0);
  return `${first}${last}`.toUpperCase();
}

function toMember(row: DecryptedListing): DirectoryMember {
  const member: DirectoryMember = {
    id: row.id,
    displayName: `${row.firstName} ${row.lastName}`.trim(),
    networkLabel: row.networkLabel,
    staff: row.staff,
    cohortLabels: row.cohortLabels,
    initials: initials(row.firstName, row.lastName),
  };
  if (row.title) {
    member.title = row.title;
  }
  if (row.docLabel) {
    member.docLabel = row.docLabel;
  }
  if (row.email) {
    member.email = row.email;
  }
  return member;
}

export type HydratedListing = DecryptedListing;

export async function hydrateDirectoryListings(
  tx: Prisma.TransactionClient,
  listings: ListingRow[],
): Promise<HydratedListing[]> {
  if (listings.length === 0) {
    return [];
  }
  const ids = listings.map((row) => row.userId);
  const networkIds = [
    ...new Set(
      listings.flatMap((row) => (row.networkId === null ? [] : [row.networkId])),
    ),
  ];
  const [titles, docs, emails, networks] = await Promise.all([
    tx.directoryShownTitle.findMany({
      where: { userId: { in: ids } },
      select: { userId: true, titleEncrypted: true },
    }),
    tx.directoryShownDoc.findMany({
      where: { userId: { in: ids } },
      select: { userId: true, docAffiliationIdEncrypted: true },
    }),
    tx.directoryShownEmail.findMany({
      where: { userId: { in: ids } },
      select: { userId: true, emailEncrypted: true },
    }),
    tx.network.findMany({
      where: { id: { in: networkIds } },
      select: { id: true, name: true },
    }),
  ]);
  const titleByUser = new Map(
    titles.map((row) => [row.userId, decryptPii(row.titleEncrypted)] as const),
  );
  const emailByUser = new Map(
    emails.map((row) => [row.userId, decryptPii(row.emailEncrypted)] as const),
  );
  const docIdByUser = new Map(
    docs.map((row) => [row.userId, decryptPii(row.docAffiliationIdEncrypted)] as const),
  );
  const affiliationIds = [...new Set(docIdByUser.values())];
  const affiliations =
    affiliationIds.length === 0
      ? []
      : await tx.docAffiliation.findMany({
          where: { id: { in: affiliationIds } },
          select: { id: true, label: true },
        });
  const labelByAffiliation = new Map(affiliations.map((row) => [row.id, row.label] as const));
  const networkById = new Map(networks.map((row) => [row.id, row.name] as const));

  return listings.map((row) => {
    const title = titleByUser.get(row.userId);
    const email = emailByUser.get(row.userId);
    const staff = row.programRole === "none";
    const affiliationId = staff ? undefined : docIdByUser.get(row.userId);
    const docLabel = affiliationId ? labelByAffiliation.get(affiliationId) : undefined;
    const listing: DecryptedListing = {
      id: row.userId,
      firstName: decryptPii(row.firstNameEncrypted),
      lastName: decryptPii(row.lastNameEncrypted),
      networkLabel: staff
        ? STAFF_ORGANIZATION
        : row.networkId
          ? (networkById.get(row.networkId) ?? "")
          : "",
      staff,
      cohortIds: [],
      cohortLabels: [],
    };
    if (title !== undefined) {
      listing.title = title;
    }
    if (docLabel !== undefined) {
      listing.docLabel = docLabel;
    }
    if (email !== undefined) {
      listing.email = email;
    }
    return listing;
  });
}

export function toDirectoryMember(row: HydratedListing): DirectoryMember {
  return toMember(row);
}

const STAFF: readonly AdminRole[] = ["admin", "super_admin", "moderator"];
const cohortQuery = z.string().uuid();

function programmesFor(claims: SessionClaims): Array<"pathways" | "lead"> {
  if (STAFF.includes(claims.adminRole)) {
    return ["pathways", "lead"];
  }
  const roles = new Set<"pathways" | "lead">();
  if (claims.programRole === "pathways" || claims.programRole === "lead") {
    roles.add(claims.programRole);
  }
  for (const role of claims.programRoles ?? []) {
    roles.add(role);
  }
  return [...roles];
}

function requestedCohort(value: string | undefined): string | undefined {
  const trimmed = value?.trim().toLowerCase();
  if (!trimmed || !cohortQuery.safeParse(trimmed).success) {
    return undefined;
  }
  return trimmed;
}

export async function attachDirectoryCohorts(
  tx: Prisma.TransactionClient,
  rows: DecryptedListing[],
  claims: SessionClaims,
): Promise<{ rows: DecryptedListing[]; cohorts: DirectoryCohortOption[] }> {
  const programmes = programmesFor(claims);
  const optionRows =
    programmes.length === 0
      ? []
      : await tx.network.findMany({
          where: { programRole: { in: programmes } },
          orderBy: [{ name: "asc" }],
          select: { id: true, name: true, archivedAt: true },
        });
  const cohorts = optionRows.map((row) => ({
    id: row.id.toLowerCase(),
    name: row.name,
    archived: row.archivedAt !== null,
  }));
  const nameById = new Map(cohorts.map((row) => [row.id, row.name] as const));
  if (rows.length === 0) {
    return { rows, cohorts };
  }
  const ids = rows.map((row) => row.id);
  const pairs = await tx.$queryRaw<{ user_id: string; network_id: string }[]>`
    SELECT user_id::text AS user_id, network_id::text AS network_id
    FROM directory_listing_cohorts(${ids}::uuid[])
  `;
  const idsByUser = new Map<string, string[]>();
  for (const pair of pairs) {
    const current = idsByUser.get(pair.user_id) ?? [];
    current.push(pair.network_id.toLowerCase());
    idsByUser.set(pair.user_id, current);
  }
  return {
    cohorts,
    rows: rows.map((row) => {
      const cohortIds = [...new Set(idsByUser.get(row.id) ?? [])];
      const cohortLabels = cohortIds
        .map((id) => nameById.get(id))
        .filter((name): name is string => name !== undefined)
        .sort((a, b) => a.localeCompare(b));
      return { ...row, cohortIds, cohortLabels };
    }),
  };
}

export async function listDirectory(
  session: SessionClaims | null,
  input: DirectoryListInput = {},
): Promise<DirectoryListResult> {
  const claims = requireRole(session, {
    clientProgramRole: input.clientProgramRole,
    clientAdminRole: input.clientAdminRole,
  });
  const q = typeof input.q === "string" ? input.q.trim() : "";
  const cohort = requestedCohort(input.cohort);

  const loaded = await withRls(
    {
      userId: claims.userId,
      programRole: claims.programRole,
      adminRole: claims.adminRole,
      status: claims.status,
    },
    async (tx) => {
      const allowed = await consumeDirectorySearch(tx, claims.userId);
      if (!allowed) {
        return { kind: "throttled" as const };
      }
      if (q.length > QUERY_MAX) {
        return { kind: "too_long" as const };
      }
      const listings = await tx.directoryListing.findMany({
        select: {
          userId: true,
          programRole: true,
          networkId: true,
          firstNameEncrypted: true,
          lastNameEncrypted: true,
        },
      });
      const hydrated = await hydrateDirectoryListings(tx, listings);
      const attached = await attachDirectoryCohorts(tx, hydrated, claims);
      return {
        kind: "ok" as const,
        rows: attached.rows,
        cohorts: attached.cohorts,
      };
    },
  );

  switch (loaded.kind) {
    case "throttled":
      return { ok: false, error: DIRECTORY_SEARCH_TRY_LATER };
    case "too_long":
      return { ok: false, error: QUERY_TOO_LONG };
    case "ok": {
      const allowed = new Set(loaded.cohorts.map((row) => row.id));
      const cohortId = cohort && allowed.has(cohort) ? cohort : undefined;
      const matched = loaded.rows.filter((row) => {
        if (!memberMatchesQuery(row, q)) {
          return false;
        }
        if (cohortId && !row.cohortIds.includes(cohortId)) {
          return false;
        }
        return true;
      });
      matched.sort((a, b) => {
        const last = a.lastName.localeCompare(b.lastName);
        if (last !== 0) {
          return last;
        }
        return a.firstName.localeCompare(b.firstName);
      });
      track("directory_search", {
        distinctId: claims.userId,
        programRole: claims.programRole,
        adminRole: claims.adminRole,
      });
      return { ok: true, members: matched.map(toMember), cohorts: loaded.cohorts };
    }
    default: {
      const exhaustive: never = loaded;
      return exhaustive;
    }
  }
}
