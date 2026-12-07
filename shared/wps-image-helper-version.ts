export const WPS_HELPER_VERSION = '1.3.0'
export const WPS_HELPER_MINIMUM_VERSION = '1.2.2'
export const WPS_HELPER_SETUP_NAME = `AIBJ-WPS-Image-Helper-Setup-${WPS_HELPER_VERSION}.exe`

export function isWpsHelperVersionSupported(version: unknown) {
  if (typeof version !== 'string') return false
  const installed = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)
  const minimum = /^(\d+)\.(\d+)\.(\d+)$/.exec(WPS_HELPER_MINIMUM_VERSION)
  if (!installed || !minimum) return false
  for (let index = 1; index <= 3; index++) {
    const value = Number(installed[index])
    const required = Number(minimum[index])
    if (value !== required) return value > required
  }
  return true
}
