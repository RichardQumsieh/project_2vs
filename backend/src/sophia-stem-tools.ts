/**
 * Sophia's math/science chat integration: STEM question detection, the rigorous
 * reasoning prompt block, the compute_math and plot_figure server tools, and
 * durable, verified storage of rendered figures (SophiaArtifact rows, kind "figure").
 */

import { randomUUID } from "node:crypto";
import { compute, COMPUTE_OPERATIONS } from "./sophia-stem-compute.js";
import { FIGURE_KINDS, renderFigurePng, renderFigureSvg, type FigureSpec } from "./sophia-stem-figures.js";
import { createLiveMediaVault, type MediaVault } from "./media-vault.js";

// ------------------------------------------------------------ detection

const STEM_PATTERNS: RegExp[] = [
  // Explicit math notation
  /\\(?:frac|int|sum|sqrt|lim|partial|infty|theta|lambda|omega|alpha|beta|sigma|pi)\b/,
  /\$[^$\n]+\$/,
  /\b\d+\s*[\^]\s*\d+/,
  /[∫∑√∂πθλΩ∞≈≠≤≥±×÷]/,
  /\b[a-z]\s*\^\s*\d/i,
  /\b\d*[a-z]\s*\^\s*2\b/i,
  /(?:^|\s)[a-z0-9)]+\s*=\s*[-+a-z0-9(]/i,
  /\b\d+\s*[+\-*/]\s*\d+\s*=/,
  // Calculus, algebra, analysis
  /\b(derivative|differentiate|integral|integrat\w*|antiderivative|limit of|limits as|taylor|maclaurin|series expansion|eigen\w*|matrices|matrix|determinant|vector space|gradient|divergence|curl|laplacian|fourier|laplace transform|differential equation|ode|pde|polynomial|quadratic|factori[sz]e|simplify|solve for|roots? of|logarithm|ln\(|trigonometry|modulo|prime numbers?|combinatoric\w*|permutation|binomial)\b/i,
  // Statistics and probability
  /\b(statistics?|statistical|standard deviation|variance|mean of|median|regression|correlat\w*|p-value|hypothesis test|t-test|chi[- ]square|confidence interval|bayes\w*|posterior|prior probability|probability|distribution|gaussian|normal dist\w*|poisson|binomial dist\w*|expected value|markov|monte carlo|anova|quartile|percentile)\b/i,
  // Physics
  /\b(physics|velocity|acceleration|momentum|kinetic energy|potential energy|newton'?s (?:law|second|first|third)|force of|friction|projectile|pendulum|oscillat\w*|harmonic|spring constant|wavelength|frequency of|refraction|diffraction|lens|mirror equation|focal length|circuit|resistor|capacitor|inductor|voltage|current through|ohm'?s law|magnetic field|electric field|coulomb|thermodynamic\w*|entropy|ideal gas|carnot|quantum|schr[oö]dinger|wave function|hamiltonian|lagrangian|lagrange multiplier|relativity|lorentz|photon|electron|gravity|gravitational|orbital|kepler|doppler|torque|angular momentum|moment of inertia|fluid|bernoulli|buoyan\w*|pressure of)\b/i,
  // Units and quantities
  /\b\d+(?:\.\d+)?\s*(?:m\/s\^?2?|km\/h|mph|kg|newtons?|joules?|watts?|volts?|ohms?|amperes?|amps|hertz|hz|pascals?|kelvin|coulombs?|tesla|mol|eV|nm)\b/i,
  /\b(convert|how many)\b[^?]{0,40}\b(km|miles?|kg|pounds?|lbs|celsius|fahrenheit|kelvin|joules?|calories|litres?|liters?|gallons?|meters?|metres?|feet|inches)\b/i,
  // Generic problem framing
  /\b(prove|proof|derive|derivation|calculate|compute|evaluate|equation|formula|theorem|lemma)\b/i,
  /\b(plot|graph|sketch|draw)\b[^?]{0,40}\b(function|curve|graph|f\(x\)|y\s*=|surface|field|diagram|histogram|distribution|trajectory|orbit)\b/i,
  /\bmath(?:s|ematics|ematical)?\b/i,
];

/** Heuristic (no model call): does this message ask for math, statistics or physics work? */
export function isStemQuestion(text: string | null | undefined): boolean {
  if (!text) return false;
  const t = text.slice(0, 4000);
  return STEM_PATTERNS.some((re) => re.test(t));
}

export const STEM_SYSTEM_BLOCK = [
  "MATH, SCIENCE AND STATISTICS MODE (this message looks like a math, physics or statistics question):",
  "- Work rigorously, like an expert physicist and mathematician. Derive step by step, define every symbol, and keep units consistent.",
  "- Verify every computed result with the compute_math tool (solve, differentiate, integrate, evaluate, statistics, units). Do not rely on mental arithmetic for anything non-trivial. If a derivation and compute_math disagree, trust the computation and redo the derivation.",
  "- Check claimed identities or answers with compute_math operation \"equivalent\". If the person's premise or a quoted claim is false, say so clearly and show the correct result.",
  "- Write mathematics in LaTeX: inline as $...$ and display as $$...$$. Do not use other delimiters.",
  "- State assumptions (e.g. idealised models, approximations, independence) and be honest about uncertainty, numerical error, and limits of the model. If a problem is ill-posed or under-determined, say what is missing.",
  "- When a figure helps (functions, data, fields, free-body, circuits, optics), call plot_figure and refer to the figure in your answer. Never describe a figure that was not produced.",
  "- If a computation fails, say so honestly; never invent numbers.",
  "- Keep your usual personality and warmth; rigour does not mean coldness.",
].join("\n");

// ------------------------------------------------------------ figures

export type FigureRef = { id: string; url: string; alt: string; width: number; height: number };

export const FIGURE_SVG_WIDTH = 960;
export const FIGURE_SVG_HEIGHT = 640;
export const FIGURE_PNG_WIDTH = 1440;
export const FIGURE_PNG_HEIGHT = Math.round((FIGURE_PNG_WIDTH * FIGURE_SVG_HEIGHT) / FIGURE_SVG_WIDTH);

export type StoredFigure = {
  id: string;
  userId: string;
  alt: string;
  width: number;
  height: number;
  svg: string;
  png: Uint8Array;
};

export interface FigureStore {
  /** Persist a figure and resolve only once it is durably recorded; throw otherwise. */
  save(figure: Omit<StoredFigure, "id">): Promise<{ id: string }>;
  /** Load a figure owned by this user, or null. */
  load(id: string, userId: string): Promise<StoredFigure | null>;
}

export class FigureStorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FigureStorageError";
  }
}

type ArtifactRow = {
  id: string;
  userId: string;
  kind: string;
  title: string | null;
  objectKey: string | null;
  metaJson: string | null;
};

type ArtifactDelegate = {
  create: (args: unknown) => Promise<ArtifactRow>;
  findFirst: (args: unknown) => Promise<ArtifactRow | null>;
};

export type FigureDb = { sophiaArtifact?: ArtifactDelegate };

/**
 * Default store: SVG + PNG go to the media vault (B2/S3 or disk), and the
 * SophiaArtifact row (kind "figure") is written and then read back to confirm
 * it exists. The SVG is also kept in metaJson so the figure can still be served
 * if the vault object is unavailable.
 */
export class PrismaFigureStore implements FigureStore {
  constructor(private readonly deps: { db?: FigureDb; vault?: MediaVault } = {}) {}

  private async delegate(): Promise<ArtifactDelegate | null> {
    if (this.deps.db) return this.deps.db.sophiaArtifact ?? null;
    if (!process.env.DATABASE_URL) return null;
    try {
      const { prisma } = await import("./db.js");
      return (prisma as unknown as FigureDb).sophiaArtifact ?? null;
    } catch {
      return null;
    }
  }

  async save(figure: Omit<StoredFigure, "id">): Promise<{ id: string }> {
    const db = await this.delegate();
    if (!db) throw new FigureStorageError("Figure storage is not available on the server (database not reachable).");
    const id = randomUUID();
    const vault = this.deps.vault ?? createLiveMediaVault();
    const base = "sophia/figures/" + figure.userId + "/" + id;
    let svgKey: string | null = null;
    let backend = "disk";
    try {
      const up = await vault.uploadBuffer(base + ".svg", new TextEncoder().encode(figure.svg), "image/svg+xml");
      svgKey = up.key;
      backend = up.backend;
      await vault.uploadBuffer(base + ".png", figure.png, "image/png");
    } catch {
      svgKey = null;
    }
    const metaJson = JSON.stringify({
      alt: figure.alt,
      width: figure.width,
      height: figure.height,
      svg: figure.svg,
      pngKey: svgKey ? svgKey.replace(/\.svg$/, ".png") : null,
    });
    try {
      await db.create({
        data: {
          id,
          userId: figure.userId,
          kind: "figure",
          title: figure.alt.slice(0, 200),
          filename: "figure-" + id + ".png",
          mimeType: "image/png",
          bytes: figure.png.byteLength,
          objectKey: svgKey,
          backend,
          metaJson,
        },
      });
    } catch (error) {
      throw new FigureStorageError("The figure could not be saved: " + (error instanceof Error ? error.message.slice(0, 160) : "database write failed"));
    }
    let check: ArtifactRow | null = null;
    try {
      check = await db.findFirst({ where: { id, userId: figure.userId, kind: "figure" } });
    } catch {
      check = null;
    }
    if (!check) throw new FigureStorageError("The figure was not recorded in storage, so it cannot be shown.");
    return { id };
  }

  async load(id: string, userId: string): Promise<StoredFigure | null> {
    const db = await this.delegate();
    if (!db) return null;
    let row: ArtifactRow | null = null;
    try {
      row = await db.findFirst({ where: { id, userId, kind: "figure" } });
    } catch {
      return null;
    }
    if (!row) return null;
    let meta: { alt?: string; width?: number; height?: number; svg?: string; pngKey?: string | null } = {};
    try { meta = row.metaJson ? JSON.parse(row.metaJson) : {}; } catch { meta = {}; }
    let svg = typeof meta.svg === "string" ? meta.svg : "";
    const vault = this.deps.vault ?? createLiveMediaVault();
    if (!svg && row.objectKey && vault.readBuffer) {
      const bytes = await vault.readBuffer(row.objectKey).catch(() => null);
      if (bytes) svg = new TextDecoder().decode(bytes);
    }
    if (!svg) return null;
    let png: Uint8Array | null = null;
    if (meta.pngKey && vault.readBuffer) png = await vault.readBuffer(meta.pngKey).catch(() => null);
    if (!png) png = renderFigurePng(svg, FIGURE_PNG_WIDTH);
    return {
      id: row.id,
      userId: row.userId,
      alt: meta.alt ?? row.title ?? "Figure",
      width: meta.width ?? FIGURE_PNG_WIDTH,
      height: meta.height ?? FIGURE_PNG_HEIGHT,
      svg,
      png,
    };
  }
}

/** In-memory store for tests. */
export class MemoryFigureStore implements FigureStore {
  readonly figures = new Map<string, StoredFigure>();
  failWrites = false;
  async save(figure: Omit<StoredFigure, "id">): Promise<{ id: string }> {
    if (this.failWrites) throw new FigureStorageError("The figure could not be saved.");
    const id = randomUUID();
    this.figures.set(id, { ...figure, id });
    return { id };
  }
  async load(id: string, userId: string): Promise<StoredFigure | null> {
    const f = this.figures.get(id);
    return f && f.userId === userId ? f : null;
  }
}

// ------------------------------------------------------------ tool execution

export type StemToolOutcome = { ok: boolean; summary: string; data?: Record<string, unknown>; error?: string };

export async function runComputeMathTool(args: Record<string, unknown>): Promise<StemToolOutcome> {
  const result = await compute(args as never);
  if (!result.ok) return { ok: false, summary: "compute_math failed", error: result.error, data: { operation: result.operation } };
  const { ok: _ok, ...rest } = result;
  // Keep trajectories compact for the model.
  if (Array.isArray(rest.t) && (rest.t as unknown[]).length > 40) {
    const t = rest.t as number[];
    const traj = rest.trajectory as number[][];
    const stride = Math.ceil(t.length / 40);
    rest.t = t.filter((_, i) => i % stride === 0);
    rest.trajectory = traj.filter((_, i) => i % stride === 0);
    rest.sampled = "Trajectory downsampled to every " + stride + " stored samples.";
  }
  const shown = typeof rest.result === "number" ? String(rest.result) : typeof rest.result === "string" ? rest.result : Array.isArray(rest.roots) ? (rest.roots as number[]).join(", ") : "";
  return { ok: true, summary: "Computed " + result.operation + (shown ? ": " + shown.slice(0, 160) : ""), data: rest };
}

export async function runPlotFigureTool(userId: string, args: Record<string, unknown>, store: FigureStore): Promise<StemToolOutcome> {
  const spec = (args.spec && typeof args.spec === "object" ? args.spec : args) as Record<string, unknown>;
  const kind = String(spec.kind ?? "");
  if (!(FIGURE_KINDS as readonly string[]).includes(kind)) {
    return { ok: false, summary: "plot_figure failed", error: "Unknown figure kind \"" + kind + "\". Use one of: " + FIGURE_KINDS.join(", ") + "." };
  }
  let svg: string;
  try {
    svg = renderFigureSvg(spec as unknown as FigureSpec);
  } catch (error) {
    return { ok: false, summary: "plot_figure failed", error: error instanceof Error ? error.message.slice(0, 300) : "The figure could not be rendered." };
  }
  let png: Uint8Array;
  try {
    png = renderFigurePng(svg, FIGURE_PNG_WIDTH);
  } catch (error) {
    return { ok: false, summary: "plot_figure failed", error: "The figure image could not be rendered: " + (error instanceof Error ? error.message.slice(0, 200) : "unknown error") };
  }
  const alt = String(args.alt ?? spec.title ?? spec.caption ?? kind.replace(/_/g, " ") + " figure").slice(0, 300);
  let id: string;
  try {
    ({ id } = await store.save({ userId, alt, width: FIGURE_PNG_WIDTH, height: FIGURE_PNG_HEIGHT, svg, png }));
  } catch (error) {
    const msg = error instanceof Error ? error.message : "The figure could not be saved.";
    return { ok: false, summary: "Figure not saved", error: msg + " The figure was not stored, so do not claim it is shown." };
  }
  const figure: FigureRef = { id, url: "/sophia/figures/" + id, alt, width: FIGURE_PNG_WIDTH, height: FIGURE_PNG_HEIGHT };
  return { ok: true, summary: "Drew a " + kind.replace(/_/g, " ") + " figure: " + alt, data: { figure, figures: [figure] } };
}

export { COMPUTE_OPERATIONS, FIGURE_KINDS };

/** Figures referenced by stored tool results of this turn (live reply). */
export function figuresFromAppended(appended: Array<{ role: string; name?: string; content?: string | null }>): FigureRef[] {
  const out: FigureRef[] = [];
  for (const body of appended) {
    if (body.role !== "tool" || body.name !== "plot_figure" || !body.content) continue;
    const refs = figuresFromToolContent(body.content);
    for (const ref of refs) if (!out.some((f) => f.id === ref.id)) out.push(ref);
  }
  return out;
}

export function figuresFromToolContent(content: string): FigureRef[] {
  try {
    const parsed = JSON.parse(content) as { ok?: boolean; data?: { figures?: unknown } };
    if (parsed.ok === false || !parsed.data || !Array.isArray(parsed.data.figures)) return [];
    return (parsed.data.figures as Array<Record<string, unknown>>)
      .filter((f) => typeof f.id === "string")
      .map((f) => ({
        id: String(f.id),
        url: "/sophia/figures/" + String(f.id),
        alt: typeof f.alt === "string" ? f.alt : "Figure",
        width: typeof f.width === "number" ? f.width : FIGURE_PNG_WIDTH,
        height: typeof f.height === "number" ? f.height : FIGURE_PNG_HEIGHT,
      }));
  } catch {
    return [];
  }
}
