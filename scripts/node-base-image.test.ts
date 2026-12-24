import { existsSync, readFileSync, readdirSync } from "fs";
import { resolve } from "path";
import { describe, expect, it } from "vitest";

// The base image is pinned to a Node patch release (mp-charts #217) so the
// shipped Node version is recorded and Dependabot can propose each new one.
// The floating `node:24-alpine` left it to whatever Docker Hub served at build
// time.
const root = resolve(__dirname, "..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");

const DOCKERFILES = ["Dockerfile", "Dockerfile.dev"];
const EXPECTED_FROM_LINES = 4;

const fromLines = DOCKERFILES.flatMap((file) =>
  read(file)
    .split("\n")
    .filter((line) => /^FROM\s/i.test(line))
    .map((line) => ({ file, line })),
);
const tag = () => fromLines[0].line.split(/\s+/)[1];

// Every place CI picks its Node: .nvmrc if there is one, and any literal
// `node-version: NN` in a workflow.
const ciMajors = [
  ...(existsSync(resolve(root, ".nvmrc")) ? [read(".nvmrc").trim()] : []),
  ...readdirSync(resolve(root, ".github/workflows"))
    .filter((f) => /\.ya?ml$/.test(f))
    .flatMap((f) => [...read(`.github/workflows/${f}`).matchAll(/node-version:\s*['"]?(\d+)/g)].map((m) => m[1])),
];

describe("Node base image pin", () => {
  it(`finds all ${EXPECTED_FROM_LINES} FROM lines`, () => {
    expect(fromLines).toHaveLength(EXPECTED_FROM_LINES);
  });

  it.each(fromLines)("$file: $line is pinned to a Node patch release", ({ line }) => {
    expect(line).toMatch(/^FROM node:\d+\.\d+\.\d+-alpine AS \w+$/);
  });

  it("uses the same tag in every stage", () => {
    const tags = new Set(fromLines.map(({ line }) => line.split(/\s+/)[1]));
    expect([...tags]).toHaveLength(1);
  });

  it("matches the Node major CI uses", () => {
    expect(ciMajors.length).toBeGreaterThan(0);
    for (const major of ciMajors) expect(tag().startsWith(`node:${major}.`)).toBe(true);
  });
});
