import { z } from "zod";
import { AdminMcpError } from "./admin-mcp-access.server";

const repo = "https://github.com/luhleao2306-blip/controladoria-replica";
const api = "https://api.github.com/repos/luhleao2306-blip/controladoria-replica/contents";
const editable = ["src", "scripts", "supabase", "db", "drizzle", "infrastructure", "public", "README.md", "package.json", "vite.config.ts"];
const pathInput = z.string().max(220).regex(/^[A-Za-z0-9_@.[\]-]+(?:\/[A-Za-z0-9_@.[\]-]+)*$/)
  .refine(path => path.split("/").every(part => !part.startsWith(".")) && editable.includes(path.split("/")[0]));

export const developmentInput = z.object({
  caminho: pathInput.optional(),
  linha_inicial: z.number().int().min(1).max(100_000).default(1),
  quantidade: z.number().int().min(1).max(80).default(60),
}).strict();

const indexEntry = z.object({ path: z.string(), type: z.enum(["file", "dir"]) });
const contents = z.object({ type: z.literal("file"), size: z.number(), encoding: z.string(), content: z.string().optional() });

export async function readDevelopmentProject({ caminho, linha_inicial, quantidade }: z.infer<typeof developmentInput>) {
  const project = { repositorio: repo, branch: "main", automacoes: ["src/lib/conta-azul-scheduler.server.ts", "infrastructure/conta-azul-scheduler"],
    edicao: "Faça um fork no GitHub e abra o fork no Codex. Use o ambiente local com dados fictícios e envie as mudanças por pull request." };
  if (!caminho) return { ...project, pastas_e_arquivos: editable };
  const encoded = caminho.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(`${api}/${encoded}?ref=main`, { redirect: "error", signal: AbortSignal.timeout(8000),
    headers: { Accept: "application/vnd.github+json", "User-Agent": "Controladoria-MCP" } });
  if (response.status === 404) throw new AdminMcpError("Esse caminho não existe na réplica pública. Consulte a pasta ou abra o repositório.");
  if (!response.ok) throw new AdminMcpError("O GitHub está indisponível para consulta agora. Abra o repositório diretamente.");
  const result: unknown = await response.json();
  if (Array.isArray(result)) {
    const files = result.flatMap(entry => {
      const item = indexEntry.safeParse(entry);
      return item.success && pathInput.safeParse(item.data.path).success ? [item.data] : [];
    });
    return { ...project, caminho, arquivos: files };
  }
  const file = contents.safeParse(result);
  const link = `${repo}/blob/main/${encoded}`;
  if (!file.success || file.data.encoding !== "base64" || !file.data.content || file.data.size > 256_000 ||
      !/\.(?:tsx?|mts|mjs|jsx?|css|md|json|sql|toml|ya?ml|txt)$/i.test(caminho)) return { ...project, caminho, arquivo: link };
  const bytes = Uint8Array.from(atob(file.data.content.replace(/\s/g, "")), c => c.charCodeAt(0));
  const lines = new TextDecoder().decode(bytes).split(/\r?\n/);
  const page = lines.slice(linha_inicial - 1, linha_inicial - 1 + quantidade);
  return { ...project, caminho, arquivo: link, linha_inicial, linhas: page.map(line => line.slice(0, 1000)),
    linhas_encurtadas: page.some(line => line.length > 1000), total_linhas: lines.length,
    proxima_linha: linha_inicial + quantidade <= lines.length ? linha_inicial + quantidade : null };
}
