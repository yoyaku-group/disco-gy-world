import { describe, expect, it } from 'vitest'
import { faceOf, isFlat, isVinyl, labelOf, sceneOf, sidesOf, sleeveOf, unplaced } from '../vinyl/pressing'
import { applyViewerPayload } from '#vinyl-payload'

describe('physical vinyl track selection', () => {
  it('only weights cuts by the physical track duration, including silent bands', () => {
    const printed = [{ position: 'A1', title: 'Start', duration_sec: 295 },
      { position: 'A2', title: 'Silent', duration: '5:10' }]
    const clips = [{ title: 'A1 Start', duration_sec: 30 }, { title: 'A3 Excerpt', duration_sec: 30 }]
    expect(sidesOf(printed, clips).A.map(row => [row.position, row.duration, row.k])).toEqual([
      ['A1', 295, 0], ['A2', '5:10', undefined], ['A3', undefined, 1],
    ])
  })
  const clips = ['A1 Bring The Bassline', 'B1 Much Bigger', 'B2 Lost In The Abyss'].map((title) => ({ title }))
  it('finds B1 on the two-groove side of SBBAGG001 even without artwork', () => {
    const sides = sidesOf(undefined, clips)
    expect(faceOf(sides, 1)).toBe('B')
    expect(sides.B).toEqual([{ position: 'B1', title: 'Much Bigger', k: 1 },
      { position: 'B2', title: 'Lost In The Abyss', k: 2 }])
    expect(faceOf(sides, -1)).toBeUndefined()
  })
  it('matches identity first across a multi-disc pressing with unavailable clips', () => {
    const sides = sidesOf([{ position: 'A1' }, { position: 'C1', edition_track_id: '98' }],
      [{ title: 'A1 Moved', edition_track_id: '98' }])
    expect(sides.A[0].k).toBeUndefined()
    expect(faceOf(sides, 0)).toEqual('C')
  })
  it('never guesses an ambiguous, missing or conflicting match', () => {
    expect(sidesOf([{ position: 'B1' }, { position: 'B1' }], clips).B.map((row) => row.k)).toEqual([undefined, undefined, 2])
    expect(sidesOf([{ position: 'B1', track_id: '11' }], [{ title: 'B1 Wrong', track_id: '12' }]).B[0].k).toBeUndefined()
    const physical = { position: 'A1', edition_track_id: '98', track_id: '11' }
    const clip = { title: 'A1 Other', edition_track_id: '98', track_id: '12' }
    expect(sidesOf([physical], [clip]).A[0].k).toBeUndefined()
    const conflict = sidesOf([{ position: 'A1', title: 'Other' }, { ...physical, position: 'C1' }], [clip])
    expect(faceOf(conflict, 0)).toBeUndefined()
    const weaker = sidesOf([physical, { position: 'B1', track_id: '12' }], [clip])
    expect(faceOf(weaker, 0)).toBeUndefined()
    expect(unplaced(conflict, [clip])).toHaveLength(1)
    expect(sidesOf([], [{ title: 'Unnumbered' }])).toEqual({})
  })
  it('only treats a single letter as a side if the pressing confirms it', () => {
    const list = [{ title: 'A New Beginning' }, { title: 'Unnumbered' }]
    expect(sidesOf([], list)).toEqual({})
    const tracks = [{ position: 'A', title: 'New Beginning' }]
    expect(sidesOf(tracks, [{ title: 'A1 New Beginning' }]).A).toEqual([
      { position: 'A', title: 'New Beginning', k: 0 },
    ])
    expect(sidesOf([{ position: 'A01' }], [{ title: 'A1 Opening' }]).A).toEqual([
      { position: 'A01', title: 'Opening', k: 0 },
    ])
    const many = sidesOf([{ position: 'A1', title: 'New Beginning' }, { position: 'A2' }], list)
    expect(many.A[0].k).toBeUndefined()
    expect(sidesOf(tracks, list).A[0]).toEqual({ position: 'A', title: 'New Beginning', k: 0 })
    expect(sidesOf(tracks, [{ title: 'B1 A New Beginning' }]).A[0].k).toBeUndefined()
  })
  it('fills only missing numbered grooves, in order, without duplicating a moved clip', () => {
    const sides = sidesOf([{ position: 'B2', title: 'LOST IN THE ABYSS' }], clips)
    expect(sides.B.map((row) => row.k)).toEqual([1, 2])
    const unordered = sidesOf([{ position: 'B2' }, { position: 'B1' }], clips.slice(1))
    expect(unordered.B.map((row) => row.position)).toEqual(['B1', 'B2'])
    expect(sides.A[0].k).toBe(0)
    const moved = sidesOf([{ position: 'C1', track_id: 8 }], [{ title: 'B1 A Title', track_id: '8' }])
    expect(Object.keys(moved)).toEqual(['C'])
  })
  it('keeps bonus tracks and ambiguous positions off the physical grooves', () => {
    const list = [{ title: 'A1 Other', track_id: 1 }, { title: 'A1 Different', track_id: 2 },
      { title: 'Bonus' }, { title: 'B1 Gabbs - Much Bigger' }]
    const sides = sidesOf([{ position: 'B1', title: 'MUCH BIGGER' }], list, {}, ['Gabbs'])
    expect(sides.A).toBeUndefined()
    expect(sides.B[0].k).toBe(3)
    expect(unplaced(sides, list).map(({ k }) => k)).toEqual([0, 1, 2])
    const remix = sidesOf([{ position: 'A1', title: 'Remix' }], [{ title: 'A1 Different - Remix' }])
    expect(remix.A[0].k).toBeUndefined()
    expect(sidesOf([{ position: 'A1', title: 'Opening' }], [{ title: 'A1 Closing' }]).A[0].k).toBeUndefined()
  })
  it('reconciles compilation credits, initials and unnumbered bonus sides from the shop', () => {
    const mix = sidesOf([{ position: 'A1', title: 'DJ Beluga92 - Angel' }],
      [{ title: 'A1 Angel' }, { title: 'C1 Bonus' }], {}, ['Various Artists'], 1)
    expect(mix.A[0].k).toBe(0)
    expect(mix.C).toBeUndefined()
    const ep = sidesOf([{ position: 'B1', title: 'B K S' }, { position: 'D1', title: 'What A Life' }],
      [{ title: 'B1 BKS' }, { title: 'D What A Life' }])
    expect(ep.B[0].k).toBe(0)
    expect(ep.D[0].k).toBe(1)
  })
  it('delivers the exact multi-disc artwork through the viewer adapter', async () => {
    const viewer = { loadAssets(assets) { this.labels = assets } }
    await applyViewerPayload(viewer, { sku: 'LP', assets: { label_c: 'c.png', label_h: 'h.png' } })
    expect(sidesOf([], [], viewer.labels)).toEqual({ C: [], H: [] })
    expect(labelOf(viewer.labels, 'C')).toBe('c.png')
    expect(labelOf(viewer.labels, 'H')).toBe('h.png')
    await applyViewerPayload(viewer, { sku: 'NEXT', assets: {} })
    expect(labelOf(viewer.labels, 'C')).toBeNull()
  })
  it('only offers the platter on physical vinyl', () => {
    for (const format of ['2x12" + 10"', '7″', 'LP', '2LP', 'Vinyl']) expect(isVinyl(format)).toBe(true)
    for (const format of ['CD', 'MP3', '', null]) expect(isVinyl(format)).toBe(false)
  })
})

describe('what the shop says of a record', () => {
  const before = { sku: 'OLD', assets: { label_a: 'a.png' }, tracklist: [] } // an answer without the new fields
  it('is flat as soon as one of the two words says so', () => {
    expect(isFlat({ ...before, viewer_state: 'still_image' })).toBe(true)
    expect(isFlat({ ...before, render_mode: 'still_image' })).toBe(true)
    expect(isFlat({ ...before, viewer_state: 'ready_3d', render_mode: 'disc_only' })).toBe(false)
    expect(isFlat(before)).toBe(false)
  })
  it('replaces the picture of the list only when it sends one', () => {
    expect(sleeveOf({ ...before, assets: { still: 'mockup.png' } })).toEqual({ src: 'mockup.png' })
    expect(sleeveOf({ ...before, assets: { cover_front: 'cut.jpg', label_a: 'a.png' } })).toEqual({ src: 'cut.jpg' })
    expect(sleeveOf(before).src).toBeUndefined()
    expect(sleeveOf({ sku: 'OLDER' }).src).toBeUndefined()
  })
  it('puts the label of each size in the middle of the paper, seen through the hole', () => {
    const paper = (more, disc_format) => sleeveOf({ ...before, disc_format, display_sleeve: { sleeve_colour: 'black', holes_mode: 'two', ...more } })
    expect(paper()).toEqual({
      src: 'a.png', paper: 'black', style: { '--label': '34.44%', '--x': '50%', '--y': '50%', '--d': '34.44%' },
    })
    expect(paper({}, '7').style['--label']).toBe('55.64%')
    expect(paper({}, '10').style['--d']).toBe('39.07%')
    const spec = { shape: 'circle', cx: .25, cy: .75, d: .5 }
    expect(paper({ holes_mode: 'one', holes_spec: spec }).style).toEqual({ '--label': '34.44%', '--x': '25%', '--y': '75%', '--d': '50%' })
    for (const holes_mode of ['none', 'back']) expect(paper({ holes_mode }).style['--d']).toBe('-100%')
  })
})

describe('shop inspection scene', () => {
  const edition = {
    sku: 'demo', verified: true, payload: { assets: { label_a: 'a.png' } }, discs: 2,
    tracks: [{ position: 'A', title: 'Opening' }, { position: 'C1', edition_track_id: 17 }],
  }
  it('uses the physical faces, original artwork and pressing identities', () => {
    const scene = sceneOf(edition)
    expect(scene.sides).toEqual(['A', 'B', 'C', 'D'])
    expect(scene.payload.assets).toEqual(edition.payload.assets)
    expect(scene.payload.render_mode).toBe('disc_only')
    expect(sceneOf({ ...edition, payload: { assets: { cover_front: 'jacket.jpg' } } })
      .payload.render_mode).toBe('sleeve_and_disc')
    expect(scene.payload.tracklist.map(track => track.edition_track_id)).toEqual(['slot-0', '17'])
    expect(edition.tracks[0].edition_track_id).toBeUndefined()
  })
  it('never draws an unverified, flat or contradictory pressing', () => {
    expect(sceneOf({ ...edition, flat: true })).toBeNull()
    expect(sceneOf({ ...edition, verified: false })).toBeNull()
    expect(sceneOf({ ...edition, discs: 0, tracks: [edition.tracks[0]] })).toBeNull()
    expect(sceneOf({ ...edition, discs: 1 })).toBeNull()
    expect(sceneOf({ ...edition, tracks: [...edition.tracks, { position: 'A1' }] })).toBeNull()
  })
})
