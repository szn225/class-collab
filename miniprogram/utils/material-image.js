// Optimize only newly selected material photos. Avatar uploads use a separate flow.
const MAX_EDGE=2048,COMPRESS_ABOVE=1024*1024,MAX_UPLOAD=10*1024*1024
function info(path){return new Promise((resolve,reject)=>wx.getImageInfo({src:path,success:resolve,fail:reject}))}
function size(path){return new Promise((resolve,reject)=>wx.getFileSystemManager().getFileInfo({filePath:path,success:r=>resolve(r.size),fail:reject}))}
async function prepareMaterialImage(file){
 const source=file.tempFilePath,originalSize=Number(file.size)||await size(source),image=await info(source)
 const ratio=Math.min(1,MAX_EDGE/Math.max(image.width,image.height)),resize=ratio<1
 if(!resize&&originalSize<=COMPRESS_ABOVE){if(originalSize>MAX_UPLOAD)throw new Error('单张图片不能超过10 MB');return {path:source,size:originalSize,originalSize}}
 const compressed=await new Promise((resolve,reject)=>wx.compressImage({src:source,quality:80,compressedWidth:Math.max(1,Math.round(image.width*ratio)),compressedHeight:Math.max(1,Math.round(image.height*ratio)),success:resolve,fail:reject}))
 const compressedSize=await size(compressed.tempFilePath),useCompressed=resize||compressedSize<originalSize
 const result={path:useCompressed?compressed.tempFilePath:source,size:useCompressed?compressedSize:originalSize,originalSize}
 if(result.size>MAX_UPLOAD)throw new Error('压缩后图片仍超过10 MB，请选择较小的图片')
 return result
}
module.exports={prepareMaterialImage}
