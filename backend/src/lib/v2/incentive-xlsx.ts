import { deflateRawSync } from 'node:zlib'
import type { Row } from './model'

export const incentiveSources: Record<string, string> = { add: '手动增加', deduct: '手动扣减', checkin: '签到积分', reversal: '撤销处理' }
const timestamp = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Shanghai' })
const escapeXml = (value: unknown) => String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const relationship = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const packageRelationship = 'http://schemas.openxmlformats.org/package/2006/relationships'
const contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml'

function worksheet(rows: (string | number)[][]) {
  return `<worksheet xmlns="${ns}"><sheetData>${rows.map(row => '<row>' + row.map(value =>
    typeof value === 'number' ? `<c><v>${value}</v></c>` : `<c t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`
  ).join('') + '</row>').join('')}</sheetData></worksheet>`
}

const crcTable = Array.from({ length: 256 }, (_, byte) => {
  let crc = byte
  for (let bit = 0; bit < 8; bit++) crc = (crc & 1 ? 0xedb88320 : 0) ^ (crc >>> 1)
  return crc
})

// The XLSX uses six small Open Packaging Convention entries.
function zip(files: Record<string, string>) {
  const local: Buffer[] = [], directory: Buffer[] = []
  let offset = 0, directorySize = 0
  for (const [path, xml] of Object.entries(files)) {
    const name = Buffer.from(path), data = Buffer.from(xml), compressed = deflateRawSync(data)
    let crc = 0xffffffff
    for (const byte of data) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8)
    const header = Buffer.alloc(30), central = Buffer.alloc(46)
    header.writeUInt32LE(0x04034b50)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(8, 8)
    header.writeUInt16LE(33, 12)
    header.writeUInt32LE((crc ^ 0xffffffff) >>> 0, 14)
    header.writeUInt32LE(compressed.length, 18)
    header.writeUInt32LE(data.length, 22)
    header.writeUInt16LE(name.length, 26)
    central.writeUInt32LE(0x02014b50)
    central.writeUInt16LE(20, 4)
    header.copy(central, 6, 4, 28)
    central.writeUInt32LE(offset, 42)
    local.push(header, name, compressed)
    directory.push(central, name)
    offset += header.length + name.length + compressed.length
    directorySize += central.length + name.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(directory.length / 2, 8)
  end.writeUInt16LE(directory.length / 2, 10)
  end.writeUInt32LE(directorySize, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, ...directory, end])
}

export function workbookXlsx(sheets: { name: string; rows: (string | number)[][] }[]) {
  const sheetParts = sheets.map((sheet, index) => {
    const number = index + 1
    return {
      path: 'xl/worksheets/sheet' + number + '.xml',
      tag: '<sheet name="' + escapeXml(sheet.name).replace(/"/g, '&quot;') + '" sheetId="' + number + '" r:id="rId' + number + '"/>',
      link: '<Relationship Id="rId' + number + '" Type="' + relationship + '/worksheet" Target="worksheets/sheet' + number + '.xml"/>',
      xml: worksheet(sheet.rows)
    }
  })
  return zip({
    '[Content_Types].xml': `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${contentType}.sheet.main+xml"/>${sheetParts.map(sheet => `<Override PartName="/${sheet.path}" ContentType="${contentType}.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `<Relationships xmlns="${packageRelationship}"><Relationship Id="rId1" Type="${relationship}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${ns}" xmlns:r="${relationship}"><sheets>${sheetParts.map(sheet => sheet.tag).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${packageRelationship}">${sheetParts.map(sheet => sheet.link).join('')}</Relationships>`,
    ...Object.fromEntries(sheetParts.map(sheet => [sheet.path, sheet.xml]))
  })
}

export function incentiveXlsx(people: Row[], entries: Row[]) {
  return workbookXlsx([
    { name: '积分汇总', rows: [['姓名', '累计获得', '累计扣减', '当前积分'], ...people.map(p => [p.name, p.earned, p.deducted, p.score])] },
    { name: '积分明细', rows: [['姓名', '积分变化', '来源', '操作人', '时间', '备注', '撤销状态'],
      ...entries.map(e => [e.name, e.delta, incentiveSources[e.source], e.operator, timestamp.format(e.at), e.reason, e.voidedBy ? '已撤销' : e.reverses ? '撤销流水' : '有效'])] }
  ])
}
