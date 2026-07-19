import { FileNode } from "../models/types";

export interface IDocsRepository {
  fetchTree(): Promise<FileNode[]>;
  fetchContent(filePath: string): Promise<string>;
}
