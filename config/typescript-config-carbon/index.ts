/**
 * Copyright IBM Corp. 2023
 *
 * This source code is licensed under the Apache-2.0 license found in the
 * LICENSE file in the root directory of this source tree.
 */
import path from 'path';
import {
  API,
  flattenDiagnosticMessage,
  type CompilerOptions,
  type Diagnostic,
} from 'typescript/sync';

const tsConfigFile = path.resolve(__dirname, '../tsconfig.base.json');

export const diagnosticToMessage = (diagnostic: Diagnostic) => {
  const filePrefix = diagnostic.fileName ? `${diagnostic.fileName}: ` : '';
  const text = flattenDiagnosticMessage(diagnostic, '\n');
  return `${filePrefix}${text}`;
};

export const loadTsCompilerOpts = (configPath: string): CompilerOptions => {
  const api = new API({ cwd: path.dirname(configPath) });

  try {
    const { config, error } = api.readConfigFile(configPath);
    if (error) {
      throw new Error(diagnosticToMessage(error));
    }
    // Parse only `compilerOptions`; `files: []` keeps file discovery out of it.
    const { options, errors } = api.parseJsonConfigFileContent(
      {
        compilerOptions: (config as { compilerOptions?: object })
          .compilerOptions,
        files: [],
      },
      { configDirectory: path.dirname(configPath) }
    );
    // TS18002 is the empty `files` list, which is intentional here.
    const optionErrors = errors.filter(
      (diagnostic) => diagnostic.code !== 18002
    );
    if (optionErrors.length > 0) {
      optionErrors.forEach((diagnostic) => {
        // eslint-disable-next-line no-console
        console.log(diagnosticToMessage(diagnostic));
      });
      throw new Error('Base TypeScript config file errors found');
    }
    return options;
  } finally {
    api.close();
  }
};

export const loadBaseTsCompilerOpts = () => {
  return loadTsCompilerOpts(tsConfigFile);
};
