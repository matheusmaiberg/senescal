import express from "express";
import path from "path";
import fs from "fs/promises";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  // Initialize Gemini API client if key is provided
  let ai: GoogleGenAI | null = null;
  if (process.env.GEMINI_API_KEY) {
    ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }

  // Parse JSON bodies
  app.use(express.json());

  // Recursive function to get all markdown files
  async function getMarkdownFiles(dir: string, baseDir: string, exclude: string[] = []): Promise<any[]> {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const nodes = [];

    for (const entry of entries) {
      const res = path.join(dir, entry.name);
      const rel = path.relative(baseDir, res);
      
      // Basic exclusions
      if (exclude.some(ex => rel.startsWith(ex) || entry.name === ex || entry.name.startsWith("."))) {
        continue;
      }
      
      if (entry.isDirectory()) {
        const children = await getMarkdownFiles(res, baseDir, exclude);
        if (children.length > 0) {
          nodes.push({
            name: entry.name,
            path: rel,
            type: "directory",
            children: children.sort((a, b) => {
              // Directories first
              if (a.type !== b.type) return a.type === "directory" ? -1 : 1;
              return a.name.localeCompare(b.name);
            })
          });
        }
      } else if (entry.name.endsWith(".md")) {
        nodes.push({
          name: entry.name,
          path: rel,
          type: "file"
        });
      }
    }
    return nodes;
  }

  // API endpoints to serve Senescal documentation
  app.get("/api/docs/tree", async (req, res) => {
    try {
      const workspaceRoot = path.join(process.cwd(), "..", "..");
      const excludeList = ["node_modules", "dist", "packages/web"]; // Don't need web source code docs
      
      const tree = await getMarkdownFiles(workspaceRoot, workspaceRoot, excludeList);
      
      res.json({ tree });
    } catch (error: any) {
      res.status(500).json({ error: "Failed to read workspace tree: " + error.message });
    }
  });

  app.get("/api/docs/content", async (req, res) => {
    const { filePath } = req.query;
    if (!filePath) {
      return res.status(400).json({ error: "Missing filePath parameter" });
    }

    try {
      const safePath = String(filePath).replace(/\.\./g, ""); // Basic path traversal protection
      const absolutePath = path.join(process.cwd(), "..", "..", safePath);
      const content = await fs.readFile(absolutePath, "utf-8");
      res.json({ content, path: safePath });
    } catch (error: any) {
      res.status(500).json({ error: "Failed to read file: " + error.message });
    }
  });

  // Express API health route
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok", uptime: process.uptime() });
  });

  // AI analysis proxy route
  app.post("/api/ai/analyze", async (req, res) => {
    const { docTitle, docContent, prompt } = req.body ?? {};
    if (!docTitle || !docContent || !prompt) {
      return res.status(400).json({ error: "Missing required parameters (docTitle, docContent, prompt)" });
    }

    // Lazy load or check initialization
    if (!ai) {
      if (process.env.GEMINI_API_KEY) {
        ai = new GoogleGenAI({
          apiKey: process.env.GEMINI_API_KEY,
          httpOptions: {
            headers: {
              "User-Agent": "aistudio-build",
            },
          },
        });
      } else {
        return res.status(400).json({ 
          error: "A chave API do Gemini não está configurada neste ambiente. Por favor, acesse o painel Settings > Secrets e defina a variável GEMINI_API_KEY." 
        });
      }
    }

    try {
      const fullPrompt = `Você é o Senescal AI, um assistente especialista em especificações técnicas e regras de negócios para desenvolvimento orientado a agentes.
Analise o seguinte documento:

Título: ${docTitle}
Conteúdo:
---
${docContent}
---

Instrução do desenvolvedor:
${prompt}

Responda em Português com clareza, objetividade, estilo profissional e formatação amigável (Markdown).`;

      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: fullPrompt,
      });

      res.json({ result: response.text || "Sem resposta do modelo." });
    } catch (error: any) {
      res.status(500).json({ error: "Erro na API do Gemini: " + error.message });
    }
  });

  // Vite integration
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*all", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
