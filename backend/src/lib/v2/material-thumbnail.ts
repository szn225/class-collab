import sharp from 'sharp'
import { AppError,ensure } from './model'
import { readImageObject,saveThumbnail,thumbnailPath } from './storage'

const maxOriginalBytes=10*1024*1024
const inFlight=new Map<string,Promise<Uint8Array<ArrayBuffer>>>()

export async function resizeImagePreview(bytes:ArrayBuffer,edge:number){
 const header=new Uint8Array(bytes,0,Math.min(12,bytes.byteLength))
 const jpeg=header[0]===255&&header[1]===216
 const png=header[0]===137&&header[1]===80&&header[2]===78&&header[3]===71
 const webp=String.fromCharCode(...header.slice(0,4))==='RIFF'&&String.fromCharCode(...header.slice(8,12))==='WEBP'
 ensure(jpeg||png||webp,'图片格式不支持',415)
 const image=sharp(bytes,{limitInputPixels:50_000_000}).rotate().timeout({seconds:3})
 const preview=await image.resize(edge,edge,{fit:'inside',withoutEnlargement:true})
  .flatten({background:'#ffffff'}).jpeg({quality:76}).toBuffer()
 return new Uint8Array(preview)
}

async function generateThumbnail(path:string){
 const original=await readImageObject(path)
 if(original.status===404)throw new AppError('图片不存在',404)
 ensure(original.ok,'图片暂不可读',503,'STORAGE')
 ensure(Number(original.headers.get('content-length'))<=maxOriginalBytes,'图片过大',413)
 const bytes=await original.arrayBuffer()
 ensure(bytes.byteLength<=maxOriginalBytes,'图片过大',413)
 const output=await resizeImagePreview(bytes,480)
 try{await saveThumbnail(path,output)}
 catch(error){
  if(error instanceof AppError&&error.status===404)throw error
  // A transient storage write failure should not discard the generated preview.
 }
 return output
}

export async function loadMaterialThumbnail(path:string){
 const cached=await readImageObject(thumbnailPath(path))
 if(cached.ok&&cached.body)return cached.body
 let pending=inFlight.get(path)
 if(!pending){
  pending=generateThumbnail(path).finally(()=>inFlight.delete(path))
  inFlight.set(path,pending)
 }
 return pending
}
