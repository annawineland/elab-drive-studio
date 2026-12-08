import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { ChevronDown, Download, FileText, Loader2, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { db } from "@/integrations/firebase/client";
import {
  ACCEPTED_FILES,
  deleteMissionFile,
  formatBytes,
  isImage,
  loadMissionFile,
  uploadMissionFile,
  type MissionFile,
} from "@/lib/mission-files";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";

type ListedFile = MissionFile & { teams?: { name: string } | null };

/**
 * Documents and photos uploaded to one notebook mission, in a dropdown under
 * it. Students see and upload to their own team's files; teachers (no
 * `teamId`) see every team's. The uploader or a teacher can delete a file.
 */
export function MissionFiles({
  missionId,
  teamId,
  userId,
  isTeacher,
  authorName,
}: {
  missionId: string;
  /** The student's team. Omit for the teacher's all-teams view. */
  teamId?: string;
  userId: string;
  isTeacher: boolean;
  authorName?: (userId: string) => string;
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const queryKey = ["mission-files", missionId, teamId ?? "all"];

  const files = useQuery({
    queryKey,
    queryFn: async () => {
      let query = db
        .from("mission_files")
        .select(
          "id, team_id, user_id, mission_id, name, mime_type, size, chunk_count, created_at, teams(name)",
        )
        .eq("mission_id", missionId);
      if (teamId) query = query.eq("team_id", teamId);
      const { data, error } = await query;
      if (error) throw error;
      return ((data ?? []) as unknown as ListedFile[]).sort((a, b) =>
        b.created_at.localeCompare(a.created_at),
      );
    },
  });

  const upload = async (picked: File[]) => {
    if (!teamId || picked.length === 0) return;
    setOpen(true);
    let uploaded = 0;
    for (const [i, file] of picked.entries()) {
      const label = picked.length > 1 ? `${i + 1} of ${picked.length}` : file.name;
      setProgress(`Uploading ${label}…`);
      try {
        await uploadMissionFile({
          file,
          teamId,
          missionId,
          userId,
          onProgress: (f) => setProgress(`Uploading ${label}… ${Math.round(f * 100)}%`),
        });
        uploaded++;
      } catch (error) {
        toast.error(error instanceof Error ? error.message : `Couldn't upload "${file.name}".`);
      }
    }
    setProgress(null);
    if (uploaded) toast.success(uploaded === 1 ? "File uploaded" : `${uploaded} files uploaded`);
    void qc.invalidateQueries({ queryKey: ["mission-files", missionId] });
    void qc.invalidateQueries({ queryKey: ["mission-activity"] });
  };

  const remove = useMutation({
    mutationFn: deleteMissionFile,
    onSuccess: () => {
      toast.success("File deleted");
      void qc.invalidateQueries({ queryKey: ["mission-files", missionId] });
      void qc.invalidateQueries({ queryKey: ["mission-activity"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Couldn't delete it."),
  });

  const list = files.data ?? [];
  const busy = progress !== null;

  return (
    <div className="mt-3">
      <Collapsible open={open} onOpenChange={setOpen}>
        <div className="flex items-center gap-2">
          <CollapsibleTrigger asChild>
            <button
              type="button"
              className="flex flex-1 items-center justify-between rounded-md border bg-muted/40 px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:bg-muted"
            >
              {teamId ? "Files" : "Team files"} ({list.length})
              <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} />
            </button>
          </CollapsibleTrigger>
          {teamId && (
            <>
              <input
                ref={input}
                type="file"
                multiple
                accept={ACCEPTED_FILES}
                className="hidden"
                onChange={(e) => {
                  const picked = [...(e.target.files ?? [])];
                  e.target.value = "";
                  void upload(picked);
                }}
              />
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => input.current?.click()}
                title="Upload documents or photos (up to 5 MB each)"
              >
                {busy ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="mr-1.5 h-4 w-4" />
                )}
                Upload
              </Button>
            </>
          )}
        </div>
        <CollapsibleContent className="mt-2 space-y-2">
          {progress && <p className="px-1 text-xs text-muted-foreground">{progress}</p>}
          {files.isLoading ? (
            <p className="px-1 text-sm text-muted-foreground">Loading…</p>
          ) : list.length === 0 ? (
            <p className="px-1 text-sm text-muted-foreground">
              {teamId
                ? "No files yet. Upload documents or photos of your work (up to 5 MB each)."
                : "No team has uploaded files to this mission yet."}
            </p>
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2">
              {list.map((f) => (
                <FileRow
                  key={f.id}
                  file={f}
                  open={open}
                  who={[
                    !teamId && f.teams?.name,
                    f.user_id === userId ? "You" : authorName?.(f.user_id),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  canDelete={isTeacher || f.user_id === userId}
                  deleting={remove.isPending && remove.variables?.id === f.id}
                  onDelete={() => {
                    if (confirm(`Delete "${f.name}"?`)) remove.mutate(f);
                  }}
                />
              ))}
            </ul>
          )}
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

function FileRow({
  file,
  open,
  who,
  canDelete,
  deleting,
  onDelete,
}: {
  file: MissionFile;
  open: boolean;
  who: string;
  canDelete: boolean;
  deleting: boolean;
  onDelete: () => void;
}) {
  const image = isImage(file.mime_type);
  // Photos load for their thumbnail once the dropdown opens; other files on click.
  const blob = useQuery({
    queryKey: ["mission-file-blob", file.id],
    enabled: open && image,
    staleTime: Infinity,
    queryFn: () => loadMissionFile(file),
  });
  const [thumb, setThumb] = useState<string | null>(null);
  useEffect(() => {
    if (!blob.data) return;
    const url = URL.createObjectURL(blob.data);
    setThumb(url);
    return () => URL.revokeObjectURL(url);
  }, [blob.data]);
  const [opening, setOpening] = useState(false);

  /** Photos and PDFs open in a new tab; other files, or `download`, save to the computer. */
  const openFile = async (download = false) => {
    // Open the tab now: browsers block popups opened after an await.
    const viewable = !download && (image || file.mime_type === "application/pdf");
    const tab = viewable ? window.open("", "_blank") : null;
    setOpening(true);
    try {
      const data = blob.data ?? (await loadMissionFile(file));
      const url = URL.createObjectURL(data);
      if (tab) tab.location.href = url;
      else {
        const link = document.createElement("a");
        link.href = url;
        link.download = file.name;
        link.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      tab?.close();
      toast.error(error instanceof Error ? error.message : "Couldn't open the file.");
    } finally {
      setOpening(false);
    }
  };

  return (
    <li className="flex items-center gap-3 rounded-lg border p-2">
      <button
        type="button"
        onClick={() => void openFile()}
        className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted"
        aria-label={`Open ${file.name}`}
      >
        {thumb ? (
          <img src={thumb} alt="" className="h-full w-full object-cover" />
        ) : opening || (image && blob.isLoading) ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : (
          <FileText className="h-5 w-5 text-muted-foreground" />
        )}
      </button>
      <div className="min-w-0 flex-1">
        <button
          type="button"
          onClick={() => void openFile()}
          className="block max-w-full truncate text-left text-sm font-medium underline-offset-2 hover:underline"
          title={file.name}
        >
          {file.name}
        </button>
        <p className="truncate text-[11px] text-muted-foreground">
          {[who, formatBytes(file.size), format(new Date(file.created_at), "MMM d")]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <Button
        variant="ghost"
        size="icon"
        className="h-8 w-8 shrink-0"
        onClick={() => void openFile(true)}
        aria-label={`Download ${file.name}`}
      >
        <Download className="h-4 w-4" />
      </Button>
      {canDelete && (
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 shrink-0"
          disabled={deleting}
          onClick={onDelete}
          aria-label={`Delete ${file.name}`}
        >
          <Trash2 className="h-4 w-4 text-destructive" />
        </Button>
      )}
    </li>
  );
}
