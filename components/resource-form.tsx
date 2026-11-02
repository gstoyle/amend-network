"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { formFieldClassName, formGridClassName } from "@/components/ui/card";
import { controlClassName, Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { VisibilityFieldset } from "@/components/visibility-fieldset";
import type { CohortOption } from "@/lib/cohorts/list";
import { RESOURCE_SOURCE_COPY, RESOURCE_SOURCES } from "@/lib/resources/labels";
import { cn } from "@/lib/utils";

export type ResourceListItem = {
  id: string;
  title: string;
  visibility: string[];
  sourceLabel: string;
  deletedAt: string | null;
};

export type ResourceFormState = {
  message?: string;
  error?: string;
};

export type IngestSlotResult = {
  ingestId: string;
  filePutUrl: string;
  thumbPutUrl: string;
};

export type ResourceFormInitial = {
  id: string;
  title: string;
  previewText: string;
  sourceLabel: string;
  folderId: string | null;
  tags: string[];
  visibility: string[];
};

export type ResourceFolderOption = {
  id: string;
  name: string;
  parentName: string | null;
};

type ResourceFormProps = {
  mintAction: (fileMimeType: string, thumbMimeType: string) => Promise<IngestSlotResult>;
  publishAction?: (
    state: ResourceFormState,
    formData: FormData,
  ) => Promise<ResourceFormState>;
  saveAction?: (
    state: ResourceFormState,
    formData: FormData,
  ) => Promise<ResourceFormState>;
  initial?: ResourceFormInitial;
  folders: ResourceFolderOption[];
  topicSuggestions: string[];
  cohorts: readonly CohortOption[];
};

const initialState: ResourceFormState = {};

export function ResourceForm({
  mintAction,
  publishAction,
  saveAction,
  initial,
  folders,
  topicSuggestions,
  cohorts,
}: ResourceFormProps) {
  const [clientError, setClientError] = useState<string | undefined>();
  const isEdit = Boolean(initial);
  const [state, formAction, pending] = useActionState(
    async (prev: ResourceFormState, formData: FormData) => {
      setClientError(undefined);
      const file = formData.get("file");
      const thumbnail = formData.get("thumbnail");
      const hasFile = file instanceof File && file.size > 0;
      const hasThumb = thumbnail instanceof File && thumbnail.size > 0;

      if (!isEdit && !hasFile) {
        return { error: "A file is required." };
      }
      if (isEdit && hasThumb && !hasFile) {
        return { error: "Choose a replacement file to change the thumbnail." };
      }

      if (hasFile && file instanceof File) {
        const thumbFile = hasThumb && thumbnail instanceof File ? thumbnail : null;
        try {
          const slots = await mintAction(file.type, thumbFile?.type ?? "");
          const [filePut, thumbPut] = await Promise.all([
            fetch(slots.filePutUrl, {
              method: "PUT",
              body: file,
              headers: { "Content-Type": file.type || "application/octet-stream" },
            }),
            thumbFile
              ? fetch(slots.thumbPutUrl, {
                  method: "PUT",
                  body: thumbFile,
                  headers: { "Content-Type": thumbFile.type || "application/octet-stream" },
                })
              : null,
          ]);
          if (!filePut.ok || (thumbPut && !thumbPut.ok)) {
            return { error: "Upload did not complete." };
          }
          formData.set("ingestId", slots.ingestId);
          formData.set("fileMimeType", file.type);
          formData.set("fileSizeBytes", String(file.size));
          formData.set("thumbMimeType", thumbFile?.type ?? "");
        } catch {
          const message = isEdit
            ? "Could not save this resource."
            : "Could not publish this file.";
          setClientError(message);
          return { error: message };
        }
      }
      formData.delete("file");
      formData.delete("thumbnail");

      if (isEdit) {
        return saveAction ? saveAction(prev, formData) : { error: "Could not save this resource." };
      }
      return publishAction
        ? publishAction(prev, formData)
        : { error: "Could not publish this file." };
    },
    initialState,
  );

  const error = clientError ?? state.error;
  const selected = new Set(initial?.visibility ?? []);

  return (
    <form action={formAction} className={formGridClassName}>
      {initial ? <input name="resourceId" type="hidden" value={initial.id} /> : null}
      <div className={cn(formFieldClassName, "lg:col-span-2")}>
        <Label htmlFor="title">Title</Label>
        <Input defaultValue={initial?.title ?? ""} id="title" name="title" required type="text" />
      </div>
      <div className={cn(formFieldClassName, "lg:col-span-2")}>
        <Label htmlFor="previewText">Preview text</Label>
        <textarea
          className={controlClassName}
          defaultValue={initial?.previewText ?? ""}
          id="previewText"
          maxLength={500}
          name="previewText"
          required
          rows={4}
        />
      </div>
      <div className={formFieldClassName}>
        <Label htmlFor="sourceLabel">Collection</Label>
        <Select
          defaultValue={initial?.sourceLabel ?? "Amend"}
          id="sourceLabel"
          name="sourceLabel"
          required
        >
          {RESOURCE_SOURCES.map((source) => (
            <option key={source} value={source}>
              {RESOURCE_SOURCE_COPY[source].label}
            </option>
          ))}
        </Select>
        <p className="mt-1 text-sm text-muted-foreground">
          Amend means you stand behind this. Members means a peer shared it.
        </p>
      </div>
      <div className={formFieldClassName}>
        <Label htmlFor="folderId">Folder</Label>
        <Select defaultValue={initial?.folderId ?? ""} id="folderId" name="folderId">
          <option value="">No folder</option>
          {folders.map((folder) => (
            <option key={folder.id} value={folder.id}>
              {folder.parentName ? `${folder.parentName} / ${folder.name}` : folder.name}
            </option>
          ))}
        </Select>
      </div>
      <div className={cn(formFieldClassName, "lg:col-span-2")}>
        <Label htmlFor="tags">Topics (comma-separated, up to 10)</Label>
        <Input
          defaultValue={initial?.tags.join(", ") ?? ""}
          id="tags"
          list="resource-topic-suggestions"
          name="tags"
          type="text"
        />
        {topicSuggestions.length > 0 ? (
          <datalist id="resource-topic-suggestions">
            {topicSuggestions.map((topic) => (
              <option key={topic} value={topic} />
            ))}
          </datalist>
        ) : null}
      </div>
      <VisibilityFieldset className="lg:col-span-2" cohorts={cohorts} selected={[...selected]} />
      <div className={formFieldClassName}>
        <Label htmlFor="file">{isEdit ? "Replacement file (optional)" : "File"}</Label>
        <Input
          accept=".pdf,.docx,.xlsx,.pptx,.jpg,.jpeg,.png,.mp4,application/pdf,image/jpeg,image/png,video/mp4"
          id="file"
          name="file"
          required={!isEdit}
          type="file"
        />
      </div>
      <div className={formFieldClassName}>
        <Label htmlFor="thumbnail">
          {isEdit ? "Replacement thumbnail (optional)" : "Thumbnail (optional)"}
        </Label>
        <Input
          accept="image/jpeg,image/png"
          aria-describedby="thumbnail-hint"
          id="thumbnail"
          name="thumbnail"
          type="file"
        />
        <p className="mt-1 text-sm text-muted-foreground" id="thumbnail-hint">
          {isEdit
            ? "Goes with a replacement file. Without one, the current thumbnail stays."
            : "Without one, members see the file-type icon, such as PDF."}
        </p>
      </div>
      {error ? (
        <p className="text-sm text-destructive lg:col-span-2" role="alert">
          {error}
        </p>
      ) : null}
      {state.message ? (
        <p className="text-sm text-foreground lg:col-span-2" role="status">
          {state.message}
        </p>
      ) : null}
      <Button className="justify-self-start lg:col-span-2" disabled={pending} type="submit">
        {pending ? (isEdit ? "Saving…" : "Publishing…") : isEdit ? "Save" : "Publish resource"}
      </Button>
    </form>
  );
}
