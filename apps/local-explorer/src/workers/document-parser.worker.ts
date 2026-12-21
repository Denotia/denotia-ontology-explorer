import { parseDocumentData, type WorkspaceFileInput } from "@denotia/core";

self.onmessage = ({data}: MessageEvent<(WorkspaceFileInput & {documentId:string})[]>) => {
  self.postMessage(data.map(f => parseDocumentData(f.documentId,f.relativePath,f.name,f.text)));
};
