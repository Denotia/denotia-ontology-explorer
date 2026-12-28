import { useEffect, useId, useRef, useState, type ChangeEvent, type ReactElement } from "react";
import type { NamedWorkspaceFile } from "@denotia/core";
import { Icon } from "@denotia/ui-workbench";

export interface WorkspaceImportControlsProps {
  readonly busy: boolean;
  readonly error: string | null;
  readonly onImport: (files: NamedWorkspaceFile[]) => void;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly preventDismiss?: boolean;
}

async function readDrop(entries: FileSystemEntry[]): Promise<NamedWorkspaceFile[]> {
  const files: NamedWorkspaceFile[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (entry.isFile) {
      if (files.length >= 2000) throw new Error("A workspace can contain at most 2,000 files.");
      const file = await new Promise<File>((ok, fail) => (entry as FileSystemFileEntry).file(ok, fail));
      files.push({file, relativePath:entry.fullPath.replace(/^\//, "")});
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail));
        if (!batch.length) break;
        entries.push(...batch);
      }
    }
  }
  return files;
}

function formatImportError(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  const text = String(error).trim();
  return text || "The workspace could not be opened.";
}

export function WorkspaceImportControls({
  busy,
  error,
  onImport,
  open: controlledOpen,
  onOpenChange,
  preventDismiss = false
}: WorkspaceImportControlsProps): ReactElement {
  const filesInputId = useId();
  const folderInputId = useId();
  const directoryAttributes = { webkitdirectory: "" };
  const [reading, setReading] = useState(false);
  const [dropError, setDropError] = useState("");
  const [internalOpen, setInternalOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);

  const open = controlledOpen ?? internalOpen;
  const setOpen = (next: boolean) => {
    setInternalOpen(next);
    onOpenChange?.(next);
  };

  const importSelection = (files: File[]) =>
    onImport(files.map(file => ({ file, relativePath: file.webkitRelativePath || file.name })));

  const handleSelection = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    setDropError("");
    if (files.length > 0) {
      importSelection(files);
      setOpen(false);
    }
  };

  const importTransfer = (transfer: DataTransfer): void => {
    if (busy || reading) return;
    setDropError("");
    const entries = Array.from(transfer.items).filter(i => i.kind === "file").map(i => i.webkitGetAsEntry?.());
    if (entries.length && entries.every((e): e is FileSystemEntry => !!e)) {
      setReading(true);
      void readDrop(entries)
        .then(files => {
          if (!files.length) throw new Error("The dropped folder contains no files.");
          onImport(files);
          setOpen(false);
        })
        .catch((e: unknown) => setDropError(formatImportError(e)))
        .finally(() => setReading(false));
    } else if (transfer.files.length) {
      importSelection(Array.from(transfer.files));
      setOpen(false);
    }
  };

  useEffect(() => {
    const enter = (event: globalThis.DragEvent) => {
      if (!Array.from(event.dataTransfer?.types ?? []).includes("Files")) return;
      event.preventDefault();
      dragDepth.current += 1;
      setDragging(true);
    };
    const leave = (event: globalThis.DragEvent) => {
      if (!Array.from(event.dataTransfer?.types ?? []).includes("Files")) return;
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDragging(false);
    };
    const over = (event: globalThis.DragEvent) => {
      if (Array.from(event.dataTransfer?.types ?? []).includes("Files")) event.preventDefault();
    };
    const drop = (event: globalThis.DragEvent) => {
      if (!Array.from(event.dataTransfer?.types ?? []).includes("Files")) return;
      event.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      if (event.dataTransfer) importTransfer(event.dataTransfer);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, [busy, reading, importTransfer]);

  useEffect(() => {
    if (!open && !dragging) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !preventDismiss) {
        event.preventDefault();
        setOpen(false);
        setDragging(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, dragging, preventDismiss]);

  return (
    <section className="ose-import-controls" aria-label="Local workspace import" data-testid="workspace-import-controls">
      <button
        type="button"
        className="ose-rail-btn ose-import-trigger"
        title="Import"
        onClick={() => setOpen(true)}
        disabled={busy || reading}
      >
        <Icon name="upload" />
        <span className="ose-rail-label">Import</span>
      </button>
      <input
        id={filesInputId}
        data-testid="file-import-input"
        type="file"
        multiple
        aria-label="Choose files or ZIP"
        accept=".yaml,.yml,.json,.zip"
        disabled={busy || reading}
        className="ose-import-hidden-input"
        onChange={handleSelection}
      />
      <input
        id={folderInputId}
        data-testid="folder-import-input"
        type="file"
        multiple
        aria-label="Choose folder"
        accept=".yaml,.yml,.json"
        disabled={busy || reading}
        className="ose-import-hidden-input"
        onChange={handleSelection}
        {...directoryAttributes}
      />
      {busy && <p role="status">Importing workspace locally…</p>}
      {error && <p role="alert">{error}</p>}
      {dropError && <p role="alert">{dropError}</p>}

      {(open || dragging) && (
        <div
          className={`ose-modal-backdrop${dragging ? " is-dragging" : ""}`}
          role="dialog"
          aria-modal="true"
          aria-label="Import local workspace"
          data-testid="local-import-dialog"
          onDragOver={event => event.preventDefault()}
          onClick={event => {
            if (event.target === event.currentTarget && !preventDismiss) {
              setOpen(false);
              setDragging(false);
            }
          }}
        >
          <div className="ose-modal-card">
            <div className="ose-modal-header">
              <div className="ose-modal-title-group">
                <span className="ose-modal-icon">
                  <Icon name="upload" size={18} />
                </span>
                <div>
                  <h2>Import a local workspace</h2>
                  <p className="ose-modal-subtitle">
                    Parsed directly in your browser · zero server storage
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="ose-modal-close"
                aria-label="Close import dialog"
                disabled={preventDismiss}
                onClick={() => {
                  setOpen(false);
                  setDragging(false);
                }}
              >
                <Icon name="close" size={16} />
              </button>
            </div>

            <div className="ose-modal-body">
              <div className="ose-import-dropzone">
                <p style={{ margin: 0 }}>
                  Choose YAML, JSON, or ZIP files, or drop files and folders anywhere in the window.
                </p>
                <div className="ose-import-cards">
                  <label htmlFor={filesInputId} className="ose-import-choice">
                    <Icon name="file" size={22} />
                    <span>Choose files or ZIP</span>
                    <small>.yaml, .yml, .json, .zip</small>
                  </label>
                  <label htmlFor={folderInputId} className="ose-import-choice">
                    <Icon name="folder" size={22} />
                    <span>Choose folder</span>
                    <small>Preserve directory structure</small>
                  </label>
                </div>
              </div>
            </div>
            <div className="ose-modal-footer">
              <button type="button" className="ose-btn-secondary" autoFocus onClick={() => setOpen(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
