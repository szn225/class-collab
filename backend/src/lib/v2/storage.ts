import { AppError, ensure } from './model'
import { measure } from './timing'
const bucket='hui-materials'
function storageConfig(){const base=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;ensure(base&&key,'存储服务未配置',503);return {base,key}}
export async function storageCall(path:string,method='POST',body?:object,timeout=15000){const {base,key}=storageConfig();const res=await fetch(`${base}/storage/v1/${path}`,{method,headers:{apikey:key,Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,cache:'no-store',signal:AbortSignal.timeout(timeout)});if(!res.ok)throw new AppError('图片服务暂时不可用',503,'STORAGE');return res.json()}
export async function uploadUrl(path:string){const data=await storageCall(`object/upload/sign/${bucket}/${path}`,'POST',{});const {base}=storageConfig();return `${base}/storage/v1${data.url}`}
export async function signedImage(path:string,seconds=300,timeout=15000){return measure('image_sign',async()=>{const data=await storageCall(`object/sign/${bucket}/${path}`,'POST',{expiresIn:seconds},timeout);const {base}=storageConfig();return `${base}/storage/v1${data.signedURL}`})}

export async function signedImages(paths:string[], seconds:number, timeout=3500):Promise<Map<string,string>> {
 const unique=[...new Set(paths.filter(Boolean))]
 if(!unique.length)return new Map()
 if(unique.length===1){
  try{return new Map([[unique[0],await signedImage(unique[0],seconds,timeout)]])}
  catch{return new Map()}
 }
 try{
  const rows=await measure('image_sign',()=>storageCall(`object/sign/${bucket}`,'POST',{paths:unique,expiresIn:seconds},timeout))
  ensure(Array.isArray(rows),'图片链接暂不可用',503,'STORAGE')
  const {base}=storageConfig(),requested=new Set(unique),urls=new Map<string,string>()
  for(const row of rows){
   if(requested.has(row?.path)&&typeof row.signedURL==='string'&&row.signedURL.startsWith('/object/sign/')){
    urls.set(row.path,`${base}/storage/v1${row.signedURL}`)
   }
  }
  return urls
 }catch{
  // Allow the text and any available images to load even during a storage outage.
  return new Map()
 }
}
export async function verifyUpload(path:string,size:number,mime:string){const {base,key}=storageConfig();const res=await fetch(`${base}/storage/v1/object/${bucket}/${path}`,{method:'HEAD',headers:{apikey:key,Authorization:`Bearer ${key}`},cache:'no-store',signal:AbortSignal.timeout(15000)});ensure(res.ok&&Number(res.headers.get('content-length'))===size&&res.headers.get('content-type')?.split(';')[0]===mime,'上传文件尚未完成或文件信息不符',409)}
export const thumbnailPath = (path:string) => `thumbnails/v1/${path}.jpg`

async function imageObject(path:string, operation:'GET'|'HEAD'|'POST', body?:Uint8Array<ArrayBuffer>){
 const {base,key}=storageConfig()
 const access=operation==='GET'?'authenticated/':''
 return fetch(`${base}/storage/v1/object/${access}${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`,{
  method:operation, headers:{apikey:key,Authorization:`Bearer ${key}`,
   ...(operation==='POST'?{'Content-Type':'image/jpeg','x-upsert':'true'}:{})},
  cache:'no-store', signal:AbortSignal.timeout(5000), body
 })
}

export const readImageObject = (path:string) => imageObject(path,'GET')

export async function writeImagePreview(path:string, bytes:Uint8Array<ArrayBuffer>){
 const saved=await imageObject(path,'POST',bytes)
 ensure(saved.ok,'缩略图暂未保存',503,'STORAGE')
}

export async function saveThumbnail(path:string, bytes:Uint8Array<ArrayBuffer>){
 const preview=thumbnailPath(path)
 await writeImagePreview(preview,bytes)
 // A cleanup may delete the source while a thumbnail is being generated.
 const original=await imageObject(path,'HEAD')
 if(original.status===404){
  await storageCall(`object/${bucket}`,'DELETE',{prefixes:[preview]})
  throw new AppError('图片已删除',404)
 }
}

export async function removeImages(paths:string[]){
 if(paths.length)await storageCall(`object/${bucket}`,'DELETE',{prefixes:paths.flatMap(path=>[path,thumbnailPath(path)])})
}

// Scope memoization to one authorized response: repeated contributor avatars and
// material photos share a signing request, but never reuse a previous response.
export function createImageSigner(){
 const pending=new Map<string,Promise<string>>()
 return (path:string,seconds=300,timeout=15000)=>{
  const key=JSON.stringify([path,seconds,timeout])
  if(!pending.has(key))pending.set(key,signedImage(path,seconds,timeout))
  return pending.get(key)!
 }
}
