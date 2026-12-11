import { timingSafeEqual } from 'node:crypto'
import { privateHash } from './identity'

type Variant = 'thumbnail' | 'avatar'
const validPath = /^[a-zA-Z0-9_-]+\/(?:[a-zA-Z0-9_-]+\/)?[a-zA-Z0-9_-]+\.(?:jpe?g|png|webp)$/i
const lifetime = 300
const sign = (variant:Variant, path:string, expires:number) =>
 privateHash(JSON.stringify(['material-image-v1',variant,path,expires]))

export function materialImageLink(variant:Variant,path:string,now:number){
 // Stable within the minute so routine list refreshes can reuse downloaded images.
 const expires=Math.floor(now/60_000)*60+lifetime
 const query=new URLSearchParams({variant,path,expires:String(expires),signature:sign(variant,path,expires)})
 return '/api/material-image?'+query.toString()
}

export function verifyMaterialImageLink(query:URLSearchParams,now:number){
 const path=query.get('path'),variant=query.get('variant'),expires=Number(query.get('expires'))
 const signature=query.get('signature')||'',remaining=expires-Math.floor(now/1000)
 if((variant!=='thumbnail'&&variant!=='avatar')||!path||path.length>250||!validPath.test(path)
  ||!Number.isSafeInteger(expires)||remaining<=0||remaining>lifetime||!/^[a-f0-9]{64}$/.test(signature))return null
 if(!timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(sign(variant,path,expires),'hex')))return null
 return {variant,path,remaining}
}
