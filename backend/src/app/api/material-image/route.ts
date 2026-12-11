import { NextRequest } from 'next/server'
import { verifyMaterialImageLink } from '@/lib/v2/material-image-link'
import { loadMaterialThumbnail } from '@/lib/v2/material-thumbnail'
import { AppError } from '@/lib/v2/model'
import { signedImage } from '@/lib/v2/storage'

export const dynamic='force-dynamic'
export const maxDuration=30

export async function GET(request:NextRequest){
 const noCache={'Cache-Control':'private, no-store'}
 try{
  const image=verifyMaterialImageLink(request.nextUrl.searchParams,Date.now())
  if(!image)return new Response(null,{status:403,headers:noCache})
  if(image.variant==='avatar'){
   const location=await signedImage(image.path,Math.min(60,image.remaining),3500)
   return new Response(null,{status:302,headers:{...noCache,Location:location}})
  }
  const body=await loadMaterialThumbnail(image.path)
  return new Response(body,{headers:{
   'Content-Type':'image/jpeg',
   'X-Content-Type-Options':'nosniff',
   'Cache-Control':`private, max-age=${image.remaining}`
  }})
 }catch(error){
  return new Response(null,{status:error instanceof AppError?error.status:503,headers:noCache})
 }
}
