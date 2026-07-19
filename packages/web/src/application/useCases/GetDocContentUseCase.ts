import { IDocsRepository } from "../../domain/ports/IDocsRepository";

export class GetDocContentUseCase {
  constructor(private docsRepository: IDocsRepository) {}

  async execute(filePath: string): Promise<string> {
    return this.docsRepository.fetchContent(filePath);
  }
}
