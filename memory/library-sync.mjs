import {pathToFileURL} from 'node:url';
// A one-shot child only. An interrupted worker must not report a complete sync.
import {runIngestion} from './ingest.mjs';

if (process.send && process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  process.once('disconnect',()=>process.exit(1));
  process.once('message', async ({dataDir,roots}) => {
    try {
      const summary=await runIngestion({
        dataDir,roots,coursesOnly:process.argv.includes('--courses-only'),
        textReady:()=>process.send({t:'textReady'})
      });
      const {changed,ok,error,removed}=summary.files;
      process.send({t:'done',summary:{files:{changed,ok,error,removed}}},err=>process.exit(err?1:0));
    } catch {
      process.exitCode=1;
      process.disconnect();
    }
  });
}
