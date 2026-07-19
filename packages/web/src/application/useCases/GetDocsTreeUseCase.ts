import { FileNode } from "../../domain/models/types";
import { IDocsRepository } from "../../domain/ports/IDocsRepository";

export class GetDocsTreeUseCase {
  constructor(private docsRepository: IDocsRepository) {}

  async execute(): Promise<FileNode[]> {
    return this.docsRepository.fetchTree();
  }
}
