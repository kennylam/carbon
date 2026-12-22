/**
 * Copyright IBM Corp. 2026
 *
 * This source code is licensed under the Apache-2.0 license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  API,
  ModuleKind,
  ModuleResolutionKind,
  SymbolFlags,
  TypeFlags,
  TypeFormatFlags,
  flattenDiagnosticMessage,
} from 'typescript/sync';

const TYPE_FORMAT_FLAGS =
  TypeFormatFlags.NoTruncation |
  TypeFormatFlags.UseAliasDefinedOutsideCurrentScope;
const MAX_TYPE_DEPTH = 4;

/**
 * Returns the exported declarations of a `.d.ts` entry point as
 * `path: type` lines. Object types are expanded so that a removed or retyped
 * property shows up as its own line; a type reached again is referenced
 * instead of expanded. Unresolvable imports are reported as `error:` lines,
 * since they silently remove exports.
 */
export function getTypeSurface(entry) {
  const root = path.dirname(entry);
  const api = new API({ cwd: root });

  try {
    const program = api.createProgram([entry], {
      module: ModuleKind.NodeNext,
      moduleResolution: ModuleResolutionKind.NodeNext,
      noEmit: true,
      skipLibCheck: true,
      strict: true,
      types: [],
    });
    const { checker } = program.getProject();
    const source = program.getSourceFile(entry);
    const diagnostics = [
      ...program.getProgramDiagnostics(),
      ...program.getGlobalDiagnostics(),
      ...program.getSyntacticDiagnostics(entry),
      ...program.getSemanticDiagnostics(entry),
    ];
    const lines = diagnostics.map(
      (diagnostic) => `error: ${flattenDiagnosticMessage(diagnostic, ' ')}`
    );

    // Types are remote handles, so identity is tracked by type id.
    const firstPaths = new Map();

    function describeType(type, keyPath, depth) {
      const isExpandable =
        depth < MAX_TYPE_DEPTH &&
        type.flags & TypeFlags.Object &&
        !checker.isArrayType(type) &&
        !checker.isTupleType(type) &&
        type.getCallSignatures().length === 0 &&
        type.getConstructSignatures().length === 0 &&
        type.getProperties().length > 0;

      if (!isExpandable) {
        lines.push(
          `${keyPath}: ${checker.typeToString(type, undefined, TYPE_FORMAT_FLAGS)}`
        );
        return;
      }
      if (firstPaths.has(type.id)) {
        lines.push(`${keyPath}: [Same as ${firstPaths.get(type.id)}]`);
        return;
      }
      firstPaths.set(type.id, keyPath);
      for (const property of type.getProperties()) {
        describeType(
          checker.getTypeOfSymbolAtLocation(property, source),
          `${keyPath}.${property.name}`,
          depth + 1
        );
      }
    }

    const moduleSymbol = checker.getSymbolAtLocation(source);
    for (const exported of checker.getExportsOfModule(moduleSymbol)) {
      const symbol =
        exported.flags & SymbolFlags.Alias
          ? checker.getAliasedSymbol(exported)
          : exported;
      if (symbol.flags & SymbolFlags.Value) {
        describeType(
          checker.getTypeOfSymbolAtLocation(symbol, source),
          exported.name,
          0
        );
      } else {
        const type = checker.getDeclaredTypeOfSymbol(symbol);
        lines.push(
          `type ${exported.name} = ${checker.typeToString(type, undefined, TYPE_FORMAT_FLAGS)}`
        );
      }
    }

    // Keep snapshots machine-independent.
    return lines.map((line) => line.split(root).join('<package>'));
  } finally {
    api.close();
  }
}

// Run as a script, print the surface as JSON so CommonJS callers (Jest) can use it.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.stdout.write(JSON.stringify(getTypeSurface(process.argv[2])));
}
