import { describe, it, expect, beforeEach, vi } from 'vitest'

// Mock the audioAnalyzer module before importing the store
vi.mock('../lib/audioAnalyzer', () => ({
  connectMicrophone: vi.fn(() => Promise.resolve(true)),
  disconnect: vi.fn(),
  getFrequencyData: vi.fn(() => ({ bass: 0.5, mid: 0.4, treble: 0.3, energy: 0.4, beat: false })),
}))

// Mock requestAnimationFrame / cancelAnimationFrame
globalThis.requestAnimationFrame = vi.fn(() => 1)
globalThis.cancelAnimationFrame = vi.fn()

const { default: useAudioStore } = await import('../stores/useAudioStore')

function resetAudioStore() {
  useAudioStore.setState({
    bass: 0,
    mid: 0,
    high: 0,
    energy: 0,
    beat: false,
    isPlaying: false,
    audioMode: 'off',
  })
}

describe('useAudioStore — Initial state', () => {
  beforeEach(resetAudioStore)

  it('starts with all levels at 0', () => {
    const s = useAudioStore.getState()
    expect(s.bass).toBe(0)
    expect(s.mid).toBe(0)
    expect(s.high).toBe(0)
    expect(s.energy).toBe(0)
  })

  it('starts not playing in off mode', () => {
    const s = useAudioStore.getState()
    expect(s.isPlaying).toBe(false)
    expect(s.audioMode).toBe('off')
  })

  it('beat is false initially', () => {
    expect(useAudioStore.getState().beat).toBe(false)
  })
})

describe('useAudioStore — setPlaying', () => {
  beforeEach(resetAudioStore)

  // A playing track must not move the visuals with made-up levels: the
  // simulated mode starts only when the visitor picks it (cycleAudioMode).
  it('setPlaying(true) keeps the off mode and starts no animation loop', () => {
    useAudioStore.getState().stopLoop()
    globalThis.requestAnimationFrame.mockClear()
    useAudioStore.getState().setPlaying(true)
    const s = useAudioStore.getState()
    expect(s.isPlaying).toBe(true)
    expect(s.audioMode).toBe('off')
    expect(globalThis.requestAnimationFrame).not.toHaveBeenCalled()
  })

  it('setPlaying(true) starts the loop when simulated mode is already chosen', () => {
    useAudioStore.getState().stopLoop()
    useAudioStore.setState({ audioMode: 'simulated' })
    globalThis.requestAnimationFrame.mockClear()
    useAudioStore.getState().setPlaying(true)
    expect(useAudioStore.getState().audioMode).toBe('simulated')
    expect(globalThis.requestAnimationFrame).toHaveBeenCalledTimes(1)
  })

  it('setPlaying(false) stops playing', () => {
    useAudioStore.getState().setPlaying(true)
    useAudioStore.getState().setPlaying(false)
    expect(useAudioStore.getState().isPlaying).toBe(false)
  })
})

describe('useAudioStore — cycleAudioMode', () => {
  beforeEach(resetAudioStore)

  it('cycles off -> simulated', async () => {
    await useAudioStore.getState().cycleAudioMode()
    const s = useAudioStore.getState()
    expect(s.audioMode).toBe('simulated')
    expect(s.isPlaying).toBe(true)
  })

  it('cycles simulated -> mic', async () => {
    useAudioStore.setState({ audioMode: 'simulated', isPlaying: true })
    await useAudioStore.getState().cycleAudioMode()
    const s = useAudioStore.getState()
    expect(s.audioMode).toBe('mic')
    expect(s.isPlaying).toBe(true)
  })

  it('cycles mic -> off', async () => {
    useAudioStore.setState({ audioMode: 'mic', isPlaying: true })
    await useAudioStore.getState().cycleAudioMode()
    const s = useAudioStore.getState()
    expect(s.audioMode).toBe('off')
    expect(s.isPlaying).toBe(false)
  })
})
