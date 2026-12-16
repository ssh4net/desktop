export async function pipeline(...streams: any[]): Promise<void> {
  if (streams.length < 2) {
    return
  }
  await new Promise<void>((resolve, reject) => {
    let current = streams[0]
    for (let i = 1; i < streams.length; i++) {
      current = current.pipe(streams[i])
    }
    current.on('finish', resolve)
    current.on('end', resolve)
    current.on('error', reject)
  })
}

// eslint-disable-next-line no-restricted-syntax
export default { pipeline }
