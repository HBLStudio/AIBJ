import { useEffect, useState } from 'react'

export function useProductionDetailAttachments(orderId: string | null) {
  const [cadFiles, setCadFiles] = useState<File[]>([])
  const [sampleFiles, setSampleFiles] = useState<File[]>([])
  const [moldFiles, setMoldFiles] = useState<File[]>([])
  const [finalFiles, setFinalFiles] = useState<File[]>([])
  const reset = () => { setCadFiles([]); setSampleFiles([]); setMoldFiles([]); setFinalFiles([]) }
  useEffect(() => { setCadFiles([]); setSampleFiles([]); setMoldFiles([]); setFinalFiles([]) }, [orderId])
  return {
    cadFiles, setCadFiles, sampleFiles, setSampleFiles, moldFiles, setMoldFiles, finalFiles, setFinalFiles, reset,
    dirty: cadFiles.length + sampleFiles.length + moldFiles.length + finalFiles.length > 0,
    appendTo: (body: FormData) => {
      for (const [slot, files] of [['cadImages', cadFiles], ['sampleImages', sampleFiles], ['moldImages', moldFiles], ['finalConfirmationImages', finalFiles]] as const) {
        for (const file of files) body.append(slot, file)
      }
    },
  }
}
