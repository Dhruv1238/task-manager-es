import { DotLottieReact } from '@lottiefiles/dotlottie-react'

/**
 * Kieth — the assistant persona the org-setup wizard already uses. Same two
 * assets (rotating bubble + lottie core); this variant adds a `working` state
 * that speeds the halo up and pulses while the pipeline runs.
 */
export default function AiOrb({
  size = 88,
  working = false,
  className = '',
}: {
  size?: number
  working?: boolean
  className?: string
}) {
  return (
    <div className={`relative shrink-0 ${className}`} style={{ width: size, height: size }} aria-hidden>
      <div
        className={`ti-orb-halo absolute -inset-[8%] rounded-full ${working ? 'is-working' : ''}`}
        style={{ filter: 'blur(14px)', opacity: working ? 0.85 : 0.4 }}
      />
      <img
        src="/kieth-ai-bubble.png"
        alt=""
        draggable={false}
        className={`ti-orb-bubble absolute inset-0 h-full w-full select-none object-contain ${working ? 'is-working' : ''}`}
      />
      <div className="absolute inset-[22%]">
        <DotLottieReact src="/kieth-ai.lottie" loop autoplay />
      </div>
      {working && <div className="ti-pulse absolute inset-[10%] rounded-full" />}
    </div>
  )
}
