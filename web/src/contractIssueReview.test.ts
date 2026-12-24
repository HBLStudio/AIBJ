import assert from 'node:assert/strict'
import test from 'node:test'
import { planContractIssue, type ContractIssueImageReview } from './contractIssueReview'

const digest = 'a'.repeat(64)

function review(overrides: Partial<ContractIssueImageReview> = {}): ContractIssueImageReview {
  return {
    versioned: true,
    contracts: [{
      contractId: 'contract-1',
      businessId: 'HT-1',
      sku: 'SKU-1',
      images: [
        { attachmentId: 'product-1', category: '产品', sourceDigest: digest, previewUrl: '/product-1' },
        { attachmentId: 'final-1', category: '最终确认', sourceDigest: digest, previewUrl: '/final-1' },
      ],
      unavailable: 0,
    }],
    totalImages: 2,
    totalUnavailable: 0,
    ...overrides,
  }
}

test('direct issue approves every readable product and final image', () => {
  assert.deepEqual(planContractIssue(review()), {
    kind: 'issue',
    imagePolicy: 'approved',
    imageApprovals: {
      'contract-1': [
        { attachmentId: 'product-1', sourceDigest: digest },
        { attachmentId: 'final-1', sourceDigest: digest },
      ],
    },
  })
})

test('direct issue keeps automatic image handling when there is no versioned image', () => {
  assert.deepEqual(planContractIssue(review({ versioned: false, contracts: [], totalImages: 0 })), {
    kind: 'issue',
    imagePolicy: 'approved',
    imageApprovals: {},
  })
  assert.deepEqual(planContractIssue(review({ totalImages: 0, contracts: [] })), {
    kind: 'issue',
    imagePolicy: 'approved',
    imageApprovals: {},
  })
})

test('direct issue does not ask the purchaser to choose when an image is unreadable', () => {
  assert.deepEqual(planContractIssue(review({ totalUnavailable: 1 })), {
    kind: 'issue',
    imagePolicy: 'approved',
    imageApprovals: {
      'contract-1': [
        { attachmentId: 'product-1', sourceDigest: digest },
        { attachmentId: 'final-1', sourceDigest: digest },
      ],
    },
  })
})
