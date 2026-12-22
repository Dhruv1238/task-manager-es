type PickerAnchorRect = Pick<DOMRect, 'left' | 'top' | 'bottom' | 'width'>

export type PopoverPos =
  | { mode: 'below'; top: number; left: number; width: number; maxHeight: number }
  | { mode: 'above'; bottom: number; left: number; width: number; maxHeight: number }

const APPROX_POPOVER_HEIGHT = 300
export const POPOVER_GAP = 8

export function calculateUserPickerPopoverPosition(
  rect: PickerAnchorRect,
  viewportWidth: number,
  viewportHeight: number,
): PopoverPos {
  const viewportPadding = 12
  const width = Math.min(Math.max(rect.width, 240), Math.max(0, viewportWidth - viewportPadding * 2))
  const left = Math.max(viewportPadding, Math.min(rect.left, viewportWidth - width - viewportPadding))
  const spaceBelow = Math.max(0, viewportHeight - rect.bottom - POPOVER_GAP - viewportPadding)
  const spaceAbove = Math.max(0, rect.top - POPOVER_GAP - viewportPadding)
  const flip = spaceBelow < APPROX_POPOVER_HEIGHT && spaceAbove > spaceBelow
  const availableHeight = flip ? spaceAbove : spaceBelow
  const maxHeight = Math.min(APPROX_POPOVER_HEIGHT, availableHeight)

  return flip
    ? { mode: 'above', bottom: viewportHeight - rect.top, left, width, maxHeight }
    : { mode: 'below', top: rect.bottom, left, width, maxHeight }
}
