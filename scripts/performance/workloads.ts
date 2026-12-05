import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import ExcelJS from 'exceljs'
import { createLaborListExportWorkbook } from '../../api/src/labor-list-export-workbook.js'
import { createImageFixtures, sampleImage, syntheticRecords } from './fixtures.js'
import { inspectListBoundaries } from './list-boundaries.js'
import { measure, summarize, timed } from './measurement.js'

export type MeasurementOptions = { rows: number; runs: number; warmups: number; scenario: string }

async function loadImages(files: string[]) {
  const images: Buffer[] = []
  // Bound file I/O like the workbook's eight-way image batches.
  for (let start = 0; start < files.length; start += 8) {
    images.push(...await Promise.all(files.slice(start, start + 8).map(file => readFile(file))))
  }
  return images
}

export async function exportCase(options: MeasurementOptions, directory: string, name: string, uniqueImages: number) {
  const sampleDirectory = path.join(directory, name)
  await mkdir(sampleDirectory)
  const fixture = await createImageFixtures(sampleDirectory, uniqueImages, options.scenario === 'broken-image')
  const records = syntheticRecords(options.rows, uniqueImages)
  const expectedImages = uniqueImages ? options.rows : 0
  const imageRead: number[] = []
  const workbook: number[] = []
  const readback: number[] = []
  const failures: Array<{ iteration: number; warmup: boolean; phase: string; code: string }> = []
  let invocation = 0
  const output: { bytes: number; readback: { rows: number; columns: number; imageRows: number } | null } = {
    bytes: 0, readback: null,
  }
  const measurement = await measure(options.warmups, options.runs, async () => {
    const measured = invocation++ >= options.warmups
    let phase = 'imageRead'
    try {
      const loaded = await timed(() => loadImages(fixture.files))
      // File reads complete before generation. This is intentionally NOT remote image download.
      phase = 'workbook'
      const generated = await timed(() => createLaborListExportWorkbook(records, {
        exportedAt: new Date('2026-11-12T00:00:00Z'),
        imageKey: record => record.image ?? '',
        loadImage: async (_record, index) => uniqueImages ? { buffer: loaded.value[index % uniqueImages]! } : null,
      }))
      phase = 'readback'
      const checked = await timed(async () => {
        const book = new ExcelJS.Workbook()
        // ExcelJS's legacy declaration differs from Node's generic Buffer; runtime accepts it.
        await book.xlsx.load(generated.value.buffer as unknown as Parameters<typeof book.xlsx.load>[0])
        const sheet = book.worksheets[0]!
        const images = sheet.getImages()
        if (sheet.rowCount !== options.rows + 1 || sheet.columnCount !== 24
          || images.length !== expectedImages || generated.value.count !== options.rows) throw new Error('readback_failed')
        for (let index = 0; index < options.rows; index++) {
          if (sheet.getCell(index + 2, 1).value !== index + 1
            || sheet.getCell(index + 2, 4).value !== `合成${index + 1}`
            || sheet.getCell(index + 2, 17).value !== 3.547) throw new Error('readback_failed')
          if (expectedImages && (images[index]!.range.tl.nativeRow !== index + 1
            || images[index]!.range.tl.nativeCol !== 1)) throw new Error('image_position_failed')
        }
        return { rows: options.rows, columns: 24, imageRows: images.length }
      })
      output.bytes = generated.value.buffer.length
      output.readback = checked.value
      // Commit all phase samples only after a complete successful iteration.
      if (measured) {
        imageRead.push(loaded.ms)
        workbook.push(generated.ms)
        readback.push(checked.ms)
      }
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error
        && ['image_failed', 'too_large', 'invalid_data'].includes(String(error.code))
        ? String(error.code) : 'operation_failed'
      failures.push({ iteration: invocation, warmup: !measured, phase, code })
      throw error
    }
  })
  const phase = (values: number[]) => values.length ? summarize(values) : null
  return {
    name, rows: options.rows, expectedImages, uniqueImages, fixtureBytes: fixture.totalBytes,
    outputBytes: output.bytes, measurement, failures, readback: output.readback,
    phases: { imageRead: phase(imageRead), workbook: phase(workbook), readback: phase(readback) },
    phaseSamplesMs: { imageRead, workbook, readback },
  }
}

export async function runWorkloads(options: MeasurementOptions, directory: string) {
  const database = await inspectListBoundaries()
  const cases = []
  for (const [name, uniqueImages] of [
    ['no-images', 0], ['reused-images', Math.min(10, options.rows)], ['unique-images', options.rows],
  ] as const) cases.push(await exportCase(options, directory, name, uniqueImages))
  return {
    ok: cases.every(item => item.measurement.errors === 0 && item.measurement.warmupErrors === 0),
    database, sampleImage, cases,
  }
}
