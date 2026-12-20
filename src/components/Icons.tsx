import type { SVGProps } from 'react'

type IconProps = SVGProps<SVGSVGElement>

function IconBase({ children, ...props }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  )
}

export function BookIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4.5 5.5A2.5 2.5 0 0 1 7 3h12.5v16H7a2.5 2.5 0 0 0-2.5 2.5z" />
      <path d="M4.5 5.5V21M8 7h7.5M8 10.5h7.5" />
    </IconBase>
  )
}

export function TrayIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 5.5h16v13H4z" />
      <path d="M4 14h4l1.5 2h5L16 14h4" />
    </IconBase>
  )
}

export function SparkIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 3.5 13.7 9l5.3 1.8-5.3 1.8L12 18l-1.7-5.4L5 10.8 10.3 9z" />
      <path d="M18.5 16.5v3M17 18h3" />
    </IconBase>
  )
}

export function ReviewIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M7 7.5h10a2 2 0 0 1 2 2v9H9a2 2 0 0 1-2-2z" />
      <path d="M7 7.5V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8" />
      <path d="m11 12 1.3 1.3L15 10.6" />
    </IconBase>
  )
}

export function GearIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19 12a7.4 7.4 0 0 0-.1-1.2l2-1.5-2-3.5-2.4 1a7.2 7.2 0 0 0-2-1.2L14 3h-4l-.5 2.6a7.2 7.2 0 0 0-2 1.2l-2.4-1-2 3.5 2 1.5A7.4 7.4 0 0 0 5 12c0 .4 0 .8.1 1.2l-2 1.5 2 3.5 2.4-1a7.2 7.2 0 0 0 2 1.2L10 21h4l.5-2.6a7.2 7.2 0 0 0 2-1.2l2.4 1 2-3.5-2-1.5c.1-.4.1-.8.1-1.2Z" />
    </IconBase>
  )
}

export function SlidersIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 7h7M15 7h5M4 17h3M11 17h9" />
      <circle cx="13" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </IconBase>
  )
}

export function PlusIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 5v14M5 12h14" />
    </IconBase>
  )
}

export function CloseIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m6 6 12 12M18 6 6 18" />
    </IconBase>
  )
}

export function SearchIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="m15 15 4.5 4.5" />
    </IconBase>
  )
}

export function ChevronLeftIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m14.5 6-6 6 6 6" />
    </IconBase>
  )
}

export function ChevronRightIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m9.5 6 6 6-6 6" />
    </IconBase>
  )
}

export function EditIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m5 16-.8 3.8L8 19l10.5-10.5-3-3z" />
      <path d="m13.5 6.5 3 3" />
    </IconBase>
  )
}

export function TrashIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M5 7h14M9 7V4.5h6V7M7 7l.7 13h8.6L17 7" />
      <path d="M10 11v5M14 11v5" />
    </IconBase>
  )
}

export function SendIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m3.5 11 17-7-6 16-4-7z" />
      <path d="m10.5 13 4.5-4.5" />
    </IconBase>
  )
}

export function ArrowUpIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 19V5M6.5 10.5 12 5l5.5 5.5" />
    </IconBase>
  )
}

export function ArrowDownIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 5v14M6.5 13.5 12 19l5.5-5.5" />
    </IconBase>
  )
}

export function StarIcon({
  filled = false,
  level = filled ? 2 : 0,
  ...props
}: IconProps & { filled?: boolean; level?: 0 | 1 | 2 }) {
  return (
    <IconBase
      {...props}
      strokeWidth={level === 0 ? 1.45 : level === 1 ? 2.2 : 1.8}
      fill={
        level === 2
          ? 'currentColor'
          : level === 1
            ? 'rgba(216, 117, 80, 0.34)'
            : 'none'
      }
    >
      <path d="m12 3.2 2.72 5.5 6.08.88-4.4 4.28 1.04 6.06L12 17.06l-5.44 2.86 1.04-6.06L3.2 9.58l6.08-.88z" />
    </IconBase>
  )
}

export function InstallIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 4v10M8 10l4 4 4-4M5 19h14" />
    </IconBase>
  )
}
