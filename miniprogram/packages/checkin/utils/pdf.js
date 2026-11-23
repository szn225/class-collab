// Error responses also arrive as ArrayBuffer because the request downloads PDF.
function pdfData(response) {
 const bytes = response.data instanceof ArrayBuffer ? new Uint8Array(response.data) : null
 const isPdf = bytes && bytes.length >= 5 && String.fromCharCode(...bytes.subarray(0, 5)) === '%PDF-'
 if (response.statusCode === 200 && isPdf) return response.data
 let body = response.data
 if (bytes) {
  try { body = decodeURIComponent(Array.from(bytes.subarray(0, 8192), b => '%' + b.toString(16).padStart(2, '0')).join('')) } catch { body = '' }
 }
 if (typeof body === 'string') { try { body = JSON.parse(body) } catch { body = null } }
 const message = body && typeof body.error === 'string' ? body.error : response.statusCode === 200 ? '导出内容无效，请重新导出 PDF' : 'PDF 导出失败，请稍后重试'
 const error = new Error(message)
 error.status = response.statusCode; error.code = body && body.code
 throw error
}
function fileFailure(error, message) {
 const result = new Error(message)
 result.diagnostic = String(error && error.errMsg || '')
 return result
}
module.exports = {pdfData, fileFailure}
