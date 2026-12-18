import { useEffect, useState } from 'react'

export default function ReportPhoto({ photo, alt }: { photo: Blob; alt: string }) {
  const [source, setSource] = useState<string>()

  useEffect(() => {
    const url = URL.createObjectURL(photo)
    setSource(url)
    return () => URL.revokeObjectURL(url)
  }, [photo])

  return source ? <img className="photo-preview" src={source} alt={alt} /> : null
}
