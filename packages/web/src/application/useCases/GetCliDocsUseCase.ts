import { FileNode } from "../../domain/models/types";
import { IDocsRepository } from "../../domain/ports/IDocsRepository";

export class GetCliDocsUseCase {
  constructor(private docsRepository: IDocsRepository) {}

  async execute(): Promise<FileNode[]> {
    const fullTree = await this.docsRepository.fetchTree();
    
    // Find the packages/cli/docs folder within the tree
    let cliDocsNode: FileNode | undefined;

    // Helper to find node by path
    const findNode = (nodes: FileNode[], targetPath: string): FileNode | undefined => {
      for (const node of nodes) {
        if (node.path === targetPath) return node;
        if (node.children) {
          const found = findNode(node.children, targetPath);
          if (found) return found;
        }
      }
      return undefined;
    };

    // The path from the backend might be 'packages/cli/docs'
    // Depending on the OS, we might need to be careful with slashes, but assuming standard paths here.
    cliDocsNode = findNode(fullTree, "packages/cli/docs") || findNode(fullTree, "packages\\cli\\docs");

    return cliDocsNode?.children || [];
  }
}
