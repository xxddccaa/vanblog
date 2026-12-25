const ts = require('typescript');

module.exports = {
  process(sourceText, sourcePath) {
    // Transpile ESM-only dependencies (e.g. htmlparser2/domutils v4) to CommonJS for Jest.
    const { outputText, sourceMapText } = ts.transpileModule(sourceText, {
      fileName: sourcePath,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        allowJs: true,
        esModuleInterop: true,
      },
    });
    return { code: outputText, map: sourceMapText };
  },
};
