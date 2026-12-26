// Owner: lot 1 (shell). A part the page can do without.
import { render, screen } from '@testing-library/react'
import { createElement, Suspense } from 'react'
import { describe, expect, it, vi } from 'vitest'
import optional from '../lib/optional'

const show = (part) => render(<Suspense fallback="waiting"><p>page{createElement(part)}</p></Suspense>)

describe('optional', () => {
  it.each([
    'Failed to fetch dynamically imported module',
    'Unable to preload CSS for /assets/WorldCanvas.css',
    "'text/html' is not a valid JavaScript MIME type.",
  ])('leaves a part that cannot be downloaded out, and says so: %s', async (message) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const missing = vi.fn()
    show(optional(() => Promise.reject(new TypeError(message)), missing))
    expect(await screen.findByText('page')).toBeInTheDocument()
    expect(missing).toHaveBeenCalled()
  })
})
