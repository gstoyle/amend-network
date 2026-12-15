import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { encryptPii } from "@/lib/crypto/pii";
import { migrator } from "@/lib/db/migrator";
import { withRls, type RlsContext } from "@/lib/db/rls";
import {
  cleanupCohortFixtures,
  createCohort,
  createCohortMember,
  newCohortFixtures,
} from "@/tests/helpers/cohort-fixtures";

/** specs/014-program-cohorts/contracts/rls.md — RLS-COH-DIR-1..4 */
const fixtures = newCohortFixtures("dir-coh-rls");

let cohortA = "";
let leadCohort = "";
let listedA = "";
let listedLead = "";
let dual = "";
let unlisted = "";

const gle: RlsContext = {
  userId: "00000000-0000-4000-8000-0000000000a1",
  programRole: "pathways",
  adminRole: "none",
  status: "active",
};

const staff: RlsContext = {
  userId: "00000000-0000-4000-8000-0000000000a2",
  programRole: "none",
  adminRole: "admin",
  status: "active",
};

async function listPair(userId: string, programRole: "pathways" | "lead", networkId: string) {
  await migrator.directoryListing.create({
    data: {
      userId,
      programRole,
      networkId,
      firstNameEncrypted: encryptPii("Ada"),
      lastNameEncrypted: encryptPii("Member"),
    },
  });
}

async function pairs(ctx: RlsContext, ids: string[]): Promise<string[]> {
  const rows = await withRls(
    ctx,
    (tx) => tx.$queryRaw<{ user_id: string; network_id: string }[]>`
      SELECT user_id::text AS user_id, network_id::text AS network_id
      FROM directory_listing_cohorts(${ids}::uuid[])
    `,
  );
  return rows.map((row) => `${row.user_id}:${row.network_id}`).sort();
}

describe("directory_listing_cohorts (RLS-COH-DIR)", () => {
  beforeAll(async () => {
    cohortA = await createCohort(fixtures, { label: "a", programRole: "pathways" });
    leadCohort = await createCohort(fixtures, { label: "lead", programRole: "lead" });
    listedA = await createCohortMember(fixtures, {
      label: "listed-a",
      programRole: "pathways",
      primaryCohortId: cohortA,
    });
    listedLead = await createCohortMember(fixtures, {
      label: "listed-lead",
      programRole: "lead",
      primaryCohortId: leadCohort,
    });
    dual = await createCohortMember(fixtures, {
      label: "dual",
      programRole: "pathways",
      primaryCohortId: cohortA,
      extraCohortIds: [leadCohort],
    });
    unlisted = await createCohortMember(fixtures, {
      label: "unlisted",
      programRole: "pathways",
      primaryCohortId: cohortA,
    });
    await listPair(listedA, "pathways", cohortA);
    await listPair(listedLead, "lead", leadCohort);
    await listPair(dual, "pathways", cohortA);
  });

  afterAll(async () => {
    if (fixtures.userIds.length > 0) {
      await migrator.directoryListing.deleteMany({ where: { userId: { in: fixtures.userIds } } });
    }
    await cleanupCohortFixtures(fixtures);
  });

  it("DIR-1: a GLE member receives cohort pairs for listed GLE members only", async () => {
    expect(await pairs(gle, [listedA, listedLead, dual])).toEqual(
      [`${listedA}:${cohortA}`, `${dual}:${cohortA}`].sort(),
    );
  });

  it("DIR-2: an unlisted target returns nothing", async () => {
    expect(await pairs(gle, [unlisted])).toEqual([]);
  });

  it("DIR-3: staff receive pairs for every listed member", async () => {
    expect(await pairs(staff, [listedA, listedLead, dual, unlisted])).toEqual(
      [
        `${listedA}:${cohortA}`,
        `${listedLead}:${leadCohort}`,
        `${dual}:${cohortA}`,
        `${dual}:${leadCohort}`,
      ].sort(),
    );
  });

  it("DIR-4: a GLE viewer of a dual-programme member does not receive the LEAD cohort", async () => {
    expect(await pairs(gle, [dual])).toEqual([`${dual}:${cohortA}`]);
  });
});
