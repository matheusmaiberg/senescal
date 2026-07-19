export interface FileNode {
  name: string;
  path: string;
  type: "file" | "directory";
  children?: FileNode[];
}

export interface DocContext {
  title: string;
  content: string;
  path: string;
}
