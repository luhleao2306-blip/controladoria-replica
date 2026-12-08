import { z } from "zod";
import { AdminMcpError } from "./admin-mcp-access.server";

const repo = "https://github.com/luhleao2306-blip/controladoria-replica";
const raw = "https://raw.githubusercontent.com/luhleao2306-blip/controladoria-replica/main";
const editable = ["src", "scripts", "supabase", "db", "drizzle", "infrastructure", "public", "README.md", "package.json", "vite.config.ts"];
const pathInput = z.string().max(220).regex(/^[A-Za-z0-9_@.[\]-]+(?:\/[A-Za-z0-9_@.[\]-]+)*$/)
  .refine(path => path.split("/").every(part => !part.startsWith(".")) && editable.includes(path.split("/")[0]));

export const developmentInput = z.object({
  caminho: pathInput.optional(),
  linha_inicial: z.number().int().min(1).max(100_000).default(1),
  quantidade: z.number().int().min(1).max(80).default(60),
}).strict();

const textFile = /\.(?:tsx?|mts|mjs|jsx?|css|md|json|sql|toml|ya?ml|txt)$/i;

async function repositoryFile(path: string) {
  const response = await fetch(`${raw}/${path}`, { redirect: "error", signal: AbortSignal.timeout(8000) });
  if (response.status === 404) throw new AdminMcpError("Esse caminho não existe na réplica pública. Consulte a pasta ou abra o repositório.");
  if (!response.ok) throw new AdminMcpError("O GitHub está indisponível para consulta agora. Abra o repositório diretamente.");
  return response;
}

export async function readDevelopmentProject({ caminho, linha_inicial, quantidade }: z.infer<typeof developmentInput>) {
  const project = { repositorio: repo, branch: "main", automacoes: ["src/lib/conta-azul-scheduler.server.ts", "infrastructure/conta-azul-scheduler"],
    edicao: "Faça um fork no GitHub e abra o fork no Codex. Use o ambiente local com dados fictícios e envie as mudanças por pull request." };
  if (!caminho) return { ...project, pastas_e_arquivos: editable };
  const encoded = caminho.split("/").map(encodeURIComponent).join("/");
  const link = `${repo}/blob/main/${encoded}`;
  if (!textFile.test(caminho)) {
    const index = z.array(z.string()).parse(await (await repositoryFile("development-index.json")).json());
    const files = new Map<string, {path: string; type: "file" | "dir"}>();
    const prefix = `${caminho}/`;
    for (const path of index) {
      if (!path.startsWith(prefix) || !pathInput.safeParse(path).success) continue;
      const [child, nested] = path.slice(prefix.length).split("/");
      const childPath = prefix + child;
      files.set(childPath, { path: childPath, type: nested ? "dir" : "file" });
    }
    if (!files.size && index.includes(caminho)) return { ...project, caminho, arquivo: link };
    return { ...project, caminho, arquivos: [...files.values()] };
  }
  const response = await repositoryFile(encoded);
  if (Number(response.headers.get("content-length")) > 256_000) return { ...project, caminho, arquivo: link };
  const source = await response.text();
  if (source.length > 256_000) return { ...project, caminho, arquivo: link };
  const lines = source.split(/\r?\n/);
  const page = lines.slice(linha_inicial - 1, linha_inicial - 1 + quantidade);
  return { ...project, caminho, arquivo: link, linha_inicial, linhas: page.map(line => line.slice(0, 1000)),
    linhas_encurtadas: page.some(line => line.length > 1000), total_linhas: lines.length,
    proxima_linha: linha_inicial + quantidade <= lines.length ? linha_inicial + quantidade : null };
}
