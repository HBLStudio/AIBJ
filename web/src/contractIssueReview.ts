export type ContractIssueImageApproval = {
  attachmentId: string
  sourceDigest: string
}

export type ContractIssueImageReview = {
  versioned: boolean
  contracts: Array<{
    contractId: string
    businessId: string
    sku: string
    images: Array<ContractIssueImageApproval & { category: string; previewUrl: string }>
    unavailable: number
  }>
  totalImages: number
  totalUnavailable: number
}

export type ContractIssuePlan =
  | { kind: 'unavailable'; unavailable: number }
  | {
      kind: 'issue'
      imagePolicy: 'approved' | 'pending' | 'none'
      imageApprovals: Record<string, ContractIssueImageApproval[]>
    }

export function planContractIssue(review: ContractIssueImageReview): ContractIssuePlan {
  if (!review.versioned) return { kind: 'issue', imagePolicy: 'pending', imageApprovals: {} }
  if (review.totalUnavailable > 0) return { kind: 'unavailable', unavailable: review.totalUnavailable }
  if (review.totalImages === 0) return { kind: 'issue', imagePolicy: 'pending', imageApprovals: {} }
  const imageApprovals: Record<string, ContractIssueImageApproval[]> = {}
  for (const contract of review.contracts) {
    imageApprovals[contract.contractId] = contract.images.map(({ attachmentId, sourceDigest }) => ({ attachmentId, sourceDigest }))
  }
  return { kind: 'issue', imagePolicy: 'approved', imageApprovals }
}
