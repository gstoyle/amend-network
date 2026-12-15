import { Button } from "@/components/ui/button";
import { formFieldClassName } from "@/components/ui/card";
import { checkboxClassName } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import type { CohortOption, CohortProgram } from "@/lib/cohorts/list";
import { cohortToken, PROGRAM_LABELS } from "@/lib/db/program-labels";

const PROGRAMMES: CohortProgram[] = ["pathways", "lead"];

/**
 * GET filter for the admin content lists. Choosing a group shows what that
 * group's members can see. "Targeted only" keeps items aimed at the group.
 */
export function AdminGroupFilter({
  action,
  cohorts,
  group,
  hidden = [],
  targeted,
}: {
  action: string;
  cohorts: readonly CohortOption[];
  group?: string;
  /** Extra GET fields, such as the announcements status tab. */
  hidden?: readonly { name: string; value: string }[];
  targeted: boolean;
}) {
  return (
    <form action={action} className="flex flex-wrap items-end gap-4" method="get">
      {hidden.map((field) => (
        <input key={field.name} name={field.name} type="hidden" value={field.value} />
      ))}
      <div className={formFieldClassName}>
        <Label htmlFor="admin-group">Group</Label>
        <Select defaultValue={group ?? ""} id="admin-group" name="group">
          <option value="">All</option>
          {PROGRAMMES.map((programme) => (
            <option key={programme} value={programme}>
              {`All of ${PROGRAM_LABELS[programme]}`}
            </option>
          ))}
          {cohorts.map((cohort) => (
            <option key={cohort.id} value={cohortToken(cohort.id)}>
              {cohort.archived ? `${cohort.name} (archived)` : cohort.name}
            </option>
          ))}
        </Select>
      </div>
      <label className="flex min-h-touch items-center gap-2 text-sm text-foreground" htmlFor="admin-group-targeted">
        <input
          className={checkboxClassName}
          defaultChecked={targeted}
          id="admin-group-targeted"
          name="targeted"
          type="checkbox"
          value="1"
        />
        Targeted only
      </label>
      <Button type="submit">Apply</Button>
    </form>
  );
}
