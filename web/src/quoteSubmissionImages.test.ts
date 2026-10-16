import assert from 'node:assert/strict'
import test from 'node:test'
import { ONE_BY_ONE_PNG } from '../../shared/test-image-bytes'
import { IMAGE_TOO_SMALL_MESSAGE } from './uploadLimits'
import { draftImageToUploadFile } from './quoteSubmissionImages'

test('rejects a 1x1 product image before compressing for submit', async () => {
  const file = new File([ONE_BY_ONE_PNG], 'image3.jpeg', { type: 'image/jpeg' })
  await assert.rejects(
    () => draftImageToUploadFile({ id: 'img-1', name: 'image3.jpeg', url: 'blob:local', file }, 'image-0.png'),
    (error: unknown) => error instanceof Error && error.message === IMAGE_TOO_SMALL_MESSAGE,
  )
})
