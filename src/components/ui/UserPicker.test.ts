import { describe, expect, it } from 'vitest'
import { calculateUserPickerPopoverPosition } from '../../lib/userPickerPopover'

describe('UserPicker dropdown positioning', () => {
  it('uses the full picker width instead of a narrow multi-select chevron width', () => {
    expect(calculateUserPickerPopoverPosition(
      { left: 120, top: 200, bottom: 248, width: 440 },
      1280,
      900,
    )).toEqual({ mode: 'below', top: 248, left: 120, width: 440, maxHeight: 300 })
  })

  it('clamps width and horizontal position inside the viewport', () => {
    expect(calculateUserPickerPopoverPosition(
      { left: 900, top: 200, bottom: 248, width: 1200 },
      1000,
      900,
    )).toEqual({ mode: 'below', top: 248, left: 12, width: 976, maxHeight: 300 })
  })

  it('opens above when space below is short and limits height to the available space', () => {
    expect(calculateUserPickerPopoverPosition(
      { left: 40, top: 300, bottom: 460, width: 360 },
      900,
      500,
    )).toEqual({ mode: 'above', bottom: 200, left: 40, width: 360, maxHeight: 280 })
  })
})
