import { createHash } from 'node:crypto'
import { authenticate } from '@/lib/v2/domain'
import { resizeImagePreview } from '@/lib/v2/material-thumbnail'
import { AppError, ensure, hash } from '@/lib/v2/model'
import { readImageObject, writeImagePreview } from '@/lib/v2/storage'
import { readState } from '@/lib/v2/store'

export const dynamic='force-dynamic'
const maxBytes=2*1024*1024
const objectPath=(key:string)=>`screen-previews/${key}.jpg`

export async function GET(_request:Request,{params}:{params:{key:string}}){
 if(!/^[a-f0-9]{64}$/.test(params.key))return new Response(null,{status:404})
 try{
  const stored=await readImageObject(objectPath(params.key))
  if(!stored.ok||!stored.body)return new Response(null,{status:stored.status===404?404:503})
  return new Response(stored.body,{headers:{
   'Content-Type':'image/jpeg','X-Content-Type-Options':'nosniff','Cache-Control':'public, max-age=31536000, immutable'
  }})
 }catch{return new Response(null,{status:503})}
}

export async function POST(request:Request,{params}:{params:{key:string}}){
 if(params.key!=='upload')return new Response(null,{status:404})
 try{
  const token=request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1]
  ensure(token,'请重新登录',401)
  authenticate(await readState(),{sessionHash:hash(token),now:Date.now()},true)
  ensure(Number(request.headers.get('content-length'))<=maxBytes,'缩略图不能超过 2 MB',413)
  const bytes=await request.arrayBuffer()
  ensure(bytes.byteLength>0&&bytes.byteLength<=maxBytes,'请上传不超过 2 MB 的缩略图',413)
  let preview:Uint8Array<ArrayBuffer>
  try{preview=await resizeImagePreview(bytes,640)}
  catch{throw new AppError('请选择有效的 JPEG、PNG 或 WebP 图片',400)}
  const key=createHash('sha256').update(preview).digest('hex')
  await writeImagePreview(objectPath(key),preview)
  return Response.json({ok:true,data:{preview:`/api/screen-preview/${key}`}})
 }catch(error){
  const known=error instanceof AppError
  return Response.json({ok:false,error:known?error.message:'暂时无法保存缩略图'},{status:known?error.status:503})
 }
}
