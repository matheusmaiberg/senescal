import { FileNode } from "../../domain/models/types";
import { IDocsRepository } from "../../domain/ports/IDocsRepository";

export class HttpDocsRepository implements IDocsRepository {
  async fetchTree(): Promise<FileNode[]> {
    const res = await fetch("/api/docs/tree");
    if (!res.ok) throw new Error("Failed to load documentation tree");
    const data = await res.json();
    return data.tree || [];
  }

  async fetchContent(filePath: string): Promise<string> {
    const res = await fetch(`/api/docs/content?filePath=${encodeURIComponent(filePath)}`);
    if (!res.ok) throw new Error("Failed to retrieve document content");
    const data = await res.json();
    return data.content || "";
  }
}
