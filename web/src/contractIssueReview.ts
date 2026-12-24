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
  {
    kind: 'issue'
    imagePolicy: 'approved'
    imageApprovals: Record<string, ContractIssueImageApproval[]>
  }

export function planContractIssue(review: ContractIssueImageReview): ContractIssuePlan {
  const imageApprovals: Record<string, ContractIssueImageApproval[]> = {}
  for (const contract of review.contracts) {
    imageApprovals[contract.contractId] = contract.images.map(({ attachmentId, sourceDigest }) => ({ attachmentId, sourceDigest }))
  }
  return { kind: 'issue', imagePolicy: 'approved', imageApprovals }
}
