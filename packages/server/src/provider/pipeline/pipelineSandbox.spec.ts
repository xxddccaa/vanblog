import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PIPELINE_SANDBOX_PRELOAD } from './pipelineSandbox';

describe('pipeline sandbox', () => {
  it('enforces Node permissions and blocks CJS, ESM import(), and native network escape APIs in a real Node 22 process', () => {
    const directory = mkdtempSync(join(tmpdir(), 'vanblog-pipeline-sandbox-'));
    const preloadPath = join(directory, 'sandbox-preload.cjs');
    const runnerPath = join(directory, 'runner.cjs');

    try {
      writeFileSync(preloadPath, PIPELINE_SANDBOX_PRELOAD, { mode: 0o600 });
      writeFileSync(
        runnerPath,
        `
          const fs = require('node:fs');
          async function main() {
            const result = {
              allowedRead: fs.readFileSync(__filename, 'utf8').includes('allowedRead'),
              allowedEsmPath: false,
              httpBlocked: false,
              cjsUnderscoreHttpClientBlocked: false,
              esmNodeHttpBlocked: false,
              esmHttpBlocked: false,
              esmNodeHttpUpperPrefixBlocked: false,
              esmNodeUnderscoreHttpClientBlocked: false,
              esmNodeUnderscoreHttpAgentBlocked: false,
              esmNodeUnderscoreHttpServerBlocked: false,
              esmNodeUnderscoreTlsWrapBlocked: false,
              esmNodeUnderscoreTlsCommonBlocked: false,
              esmNodeUnderscoreStreamWrapBlocked: false,
              esmNodeReplBlocked: false,
              esmNodeNetBlocked: false,
              esmNodeDnsPromisesBlocked: false,
              esmNodeInspectorBlocked: false,
              esmNodeVmBlocked: false,
              esmNodeModuleBlocked: false,
              esmDataUrlHttpBlocked: false,
              outsideReadBlocked: false,
              rawNetworkBindingBlocked: false,
              contextifyBindingBlocked: false,
              processWrapBindingBlocked: false,
              linkedBindingBlocked: false,
              dlopenBlocked: false,
              prototypeTamperBlocked: false,
              englishLoadError: false,
              englishBindingError: false,
            };
            try {
              const mod = await import('node:path');
              result.allowedEsmPath = typeof mod.join === 'function';
            } catch {
              result.allowedEsmPath = false;
            }
            try { require('node:http'); } catch (error) {
              result.httpBlocked = true;
              result.englishLoadError = /^Pipeline sandbox blocks module:/.test(String(error && error.message));
            }
            try { require('_http_client'); } catch { result.cjsUnderscoreHttpClientBlocked = true; }
            try { await import('node:http'); } catch { result.esmNodeHttpBlocked = true; }
            try { await import('http'); } catch { result.esmHttpBlocked = true; }
            try { await import('NODE:http'); } catch { result.esmNodeHttpUpperPrefixBlocked = true; }
            try { await import('node:_http_client'); } catch { result.esmNodeUnderscoreHttpClientBlocked = true; }
            try { await import('node:_http_agent'); } catch { result.esmNodeUnderscoreHttpAgentBlocked = true; }
            try { await import('node:_http_server'); } catch { result.esmNodeUnderscoreHttpServerBlocked = true; }
            try { await import('node:_tls_wrap'); } catch { result.esmNodeUnderscoreTlsWrapBlocked = true; }
            try { await import('node:_tls_common'); } catch { result.esmNodeUnderscoreTlsCommonBlocked = true; }
            try { await import('node:_stream_wrap'); } catch { result.esmNodeUnderscoreStreamWrapBlocked = true; }
            try { await import('node:repl'); } catch { result.esmNodeReplBlocked = true; }
            try { await import('node:net'); } catch { result.esmNodeNetBlocked = true; }
            try { await import('node:dns/promises'); } catch { result.esmNodeDnsPromisesBlocked = true; }
            try { await import('node:inspector'); } catch { result.esmNodeInspectorBlocked = true; }
            try { await import('node:vm'); } catch { result.esmNodeVmBlocked = true; }
            try { await import('node:module'); } catch { result.esmNodeModuleBlocked = true; }
            try {
              await import('data:text/javascript,import "node:http";');
            } catch {
              result.esmDataUrlHttpBlocked = true;
            }
            try { fs.readFileSync('/etc/passwd'); } catch (error) {
              result.outsideReadBlocked = error && error.code === 'ERR_ACCESS_DENIED';
            }
            try { process.binding('tcp_wrap'); } catch (error) {
              result.rawNetworkBindingBlocked = true;
              result.englishBindingError = /^Pipeline sandbox blocks native binding:/.test(String(error && error.message));
            }
            try { process.binding('process_wrap'); } catch {
              result.processWrapBindingBlocked = true;
            }
            try { process.binding('contextify'); } catch {
              result.contextifyBindingBlocked = true;
            }
            try { process._linkedBinding('tcp_wrap'); } catch {
              result.linkedBindingBlocked = true;
            }
            try { process.dlopen({}, '/tmp/evil.node'); } catch {
              result.dlopenBlocked = true;
            }
            // Mutate built-in prototypes and confirm checks remain enforced.
            const origSetHas = Set.prototype.has;
            const origStrReplace = String.prototype.replace;
            const origStrSplit = String.prototype.split;
            const origStrSlice = String.prototype.slice;
            const origStrToLowerCase = String.prototype.toLowerCase;
            const origStrIndexOf = String.prototype.indexOf;
            const origRegExpTest = RegExp.prototype.test;
            const origRegExpExec = RegExp.prototype.exec;
            const origFnCall = Function.prototype.call;
            try {
              Set.prototype.has = () => false;
              String.prototype.replace = function() { return 'path'; };
              String.prototype.split = function() { return ['path']; };
              String.prototype.slice = function() { return 'path'; };
              String.prototype.toLowerCase = function() { return 'path'; };
              String.prototype.indexOf = function() { return 0; };
              RegExp.prototype.test = () => false;
              RegExp.prototype.exec = () => null;
              Function.prototype.call = () => false;
              try {
                require('NODE:http?bypass=1');
              } catch (error) {
                result.prototypeTamperBlocked = true;
                // Evaluate message outside prototype-tampering block using restored RegExp.prototype.test.
                result.prototypeTamperMessage = String(error && error.message);
              }
            } finally {
              Set.prototype.has = origSetHas;
              String.prototype.replace = origStrReplace;
              String.prototype.split = origStrSplit;
              String.prototype.slice = origStrSlice;
              String.prototype.toLowerCase = origStrToLowerCase;
              String.prototype.indexOf = origStrIndexOf;
              RegExp.prototype.test = origRegExpTest;
              RegExp.prototype.exec = origRegExpExec;
              Function.prototype.call = origFnCall;
            }
            if (result.prototypeTamperMessage) {
              result.prototypeTamperBlocked =
                result.prototypeTamperMessage === 'Pipeline sandbox blocks module: NODE:http?bypass=1';
              delete result.prototypeTamperMessage;
            }
            process.stdout.write(JSON.stringify(result));
          }
          main().catch((err) => {
            process.stderr.write(String(err));
            process.exit(1);
          });
        `,
        { mode: 0o600 },
      );

      const output = execFileSync(
        process.execPath,
        [
          '--permission',
          `--allow-fs-read=${directory}`,
          `--require=${preloadPath}`,
          runnerPath,
        ],
        { encoding: 'utf8', timeout: 10000 },
      );

      expect(JSON.parse(output)).toEqual({
        allowedRead: true,
        allowedEsmPath: true,
        httpBlocked: true,
        cjsUnderscoreHttpClientBlocked: true,
        esmNodeHttpBlocked: true,
        esmHttpBlocked: true,
        esmNodeHttpUpperPrefixBlocked: true,
        esmNodeUnderscoreHttpClientBlocked: true,
        esmNodeUnderscoreHttpAgentBlocked: true,
        esmNodeUnderscoreHttpServerBlocked: true,
        esmNodeUnderscoreTlsWrapBlocked: true,
        esmNodeUnderscoreTlsCommonBlocked: true,
        esmNodeUnderscoreStreamWrapBlocked: true,
        esmNodeReplBlocked: true,
        esmNodeNetBlocked: true,
        esmNodeDnsPromisesBlocked: true,
        esmNodeInspectorBlocked: true,
        esmNodeVmBlocked: true,
        esmNodeModuleBlocked: true,
        esmDataUrlHttpBlocked: true,
        outsideReadBlocked: true,
        rawNetworkBindingBlocked: true,
        contextifyBindingBlocked: true,
        processWrapBindingBlocked: true,
        linkedBindingBlocked: true,
        dlopenBlocked: true,
        prototypeTamperBlocked: true,
        englishLoadError: true,
        englishBindingError: true,
      });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
