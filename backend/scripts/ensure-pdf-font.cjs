// Restore the OFL font when deploying via a source-only API artifact.
const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path');
const file=path.join(__dirname,'../assets/fonts/NotoSansSC.ttf'),expected='a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da';
const valid=b=>crypto.createHash('sha256').update(b).digest('hex')===expected;
async function main(){if(fs.existsSync(file)&&valid(fs.readFileSync(file)))return;const res=await fetch('https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf',{signal:AbortSignal.timeout(120000)});if(!res.ok)throw Error('Font download failed');const data=Buffer.from(await res.arrayBuffer());if(!valid(data))throw Error('Font integrity check failed');fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,data);console.log('Verified PDF CJK font');}
main().catch(e=>{console.error(e.message);process.exitCode=1});
