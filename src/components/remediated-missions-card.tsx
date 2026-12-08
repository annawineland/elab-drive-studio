import { useMemo } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { RotateCcw } from "lucide-react";
import { db } from "@/integrations/firebase/client";
import {
  remediatedAt,
  useGradingTeams,
  useMissionActivity,
  useMissionGrades,
} from "@/components/mission-grading";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/**
 * Teacher overview: scored missions a team has revised since (remediated),
 * oldest revision first, each linking to that team's notebook review.
 */
export function RemediatedMissionsCard() {
  const grades = useMissionGrades();
  const activity = useMissionActivity();
  const teams = useGradingTeams(true);
  const missions = useQuery({
    queryKey: ["remediation-missions"],
    queryFn: async () => {
      const { data, error } = await db.from("stage_missions").select("id, stage, title");
      if (error) throw error;
      return data ?? [];
    },
  });

  const rows = useMemo(() => {
    const teamById = new Map((teams.data ?? []).map((t) => [t.id, t]));
    const missionById = new Map((missions.data ?? []).map((m) => [m.id, m]));
    return (grades.data ?? [])
      .flatMap((grade) => {
        const revised = remediatedAt(grade, activity.data);
        const team = teamById.get(grade.team_id);
        const mission = missionById.get(grade.mission_id);
        return revised && team && mission ? [{ grade, revised, team, mission }] : [];
      })
      .sort((a, b) => a.revised.localeCompare(b.revised));
  }, [grades.data, activity.data, teams.data, missions.data]);

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <RotateCcw className="h-4 w-4 text-primary" />
          Remediated — ready to re-score
          {rows.length > 0 && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">
              {rows.length}
            </span>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No revisions waiting. When a team edits a response or uploads a file to a mission after
            you score it, it shows up here.
          </p>
        ) : (
          rows.map(({ grade, revised, team, mission }) => (
            <Link
              key={grade.id}
              to="/review/$teamId"
              params={{ teamId: team.id }}
              search={{ stage: mission.stage }}
              className="flex items-center justify-between gap-3 rounded-lg border p-2.5 transition-colors hover:bg-muted/50"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{mission.title}</p>
                <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  {team.mods?.name ? `${team.mods.name} · ` : ""}
                  {team.name} · revised {format(new Date(revised), "MMM d")}
                </p>
              </div>
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">
                was {grade.total_points}/{grade.possible_points}
              </span>
            </Link>
          ))
        )}
      </CardContent>
    </Card>
  );
}
