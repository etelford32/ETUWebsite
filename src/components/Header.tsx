"use client";

import { useState, useRef, useEffect, useLayoutEffect, useCallback } from "react";
import WishlistButton from "@/components/WishlistButton";
import DemoSignupButton from "@/components/DemoSignupButton";
import DemoRibbon from "@/components/DemoRibbon";
import Link from "next/link";
import { usePathname } from "next/navigation";
import Image from "next/image";
import { useFactionNav } from "@/components/FactionNavProvider";

type MenuKey = "features";

// useLayoutEffect measures DOM before paint; fall back to useEffect on the server.
const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;


// Everything under the "Game" menu, desktop and mobile.
const GAME_LINKS = [
  { href: "/bosses", label: "Bosses" },
  { href: "/bestiary", label: "Bestiary" },
  { href: "/zones", label: "Zones" },
  { href: "/ship-designer", label: "Ship Designer" },
  { href: "/audio", label: "Soundtrack" },
  { href: "/leaderboard", label: "Leaderboard" },
  { href: "/roadmap", label: "Roadmap" },
  { href: "/backlog", label: "Backlog" },
] as const;

const PRIMARY_LINKS = [
  { href: "/devlog", label: "Devlog" },
  { href: "/feedback", label: "Feedback" },
  { href: "/faq", label: "FAQ" },
] as const;

type StaffAccess = { signedIn: boolean; isAdmin: boolean; isSuperuser: boolean };

/**
 * Whether anyone is signed in, plus admin/superuser shortcuts for that
 * account (role read server-side).
 */
function useStaffAccess(): StaffAccess {
  const [access, setAccess] = useState<StaffAccess>({ signedIn: false, isAdmin: false, isSuperuser: false });
  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/session")
      .then((res) => res.json())
      .then((data) => {
        if (cancelled || !data?.authenticated) return;
        const role = data.user?.role;
        setAccess({
          signedIn: true,
          isAdmin: role === "admin" || role === "staff",
          isSuperuser: data.user?.isSuperuser === true,
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return access;
}

export default function Header() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const staff = useStaffAccess();
  const factionLinks = useFactionNav();
  const liveFactionCount = factionLinks.filter((f) => f.status === "live").length;
  const [openMenu, setOpenMenu] = useState<MenuKey | null>(null);
  const navRef = useRef<HTMLElement>(null);

  const closeMenus = useCallback(() => setOpenMenu(null), []);
  const closeMobileMenu = useCallback(() => setMobileMenuOpen(false), []);
  const toggleMenu = (key: MenuKey) =>
    setOpenMenu((current) => (current === key ? null : key));

  // Close the desktop dropdowns on outside click or Escape.
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (navRef.current && !navRef.current.contains(event.target as Node)) {
        setOpenMenu(null);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpenMenu(null);
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  return (
    <>
    {/* Demo-day ribbon: in normal flow above the sticky header, so it scrolls away */}
    <DemoRibbon />
    <header className="sticky top-0 z-40 backdrop-blur-xl bg-slate-950/85 border-b border-white/10">
      <div className="max-w-7xl mx-auto px-4 lg:px-6">
        <div className="flex items-center justify-between gap-6 h-16">
          {/* Logo */}
          <Link href="/#home" className="flex items-center gap-3 shrink-0">
            <Image
              src="/brand/etu-wordmark.png"
              alt=""
              width={73}
              height={30}
              // With sizes, the browser picks the smallest file that covers
              // 73 CSS px at its density (128w on most phones) instead of
              // jumping straight to 2x's 256w file.
              sizes="73px"
            />
            <span className="font-display font-bold text-sm sm:text-base tracking-wide text-white whitespace-nowrap">
              Explore the Universe 2175
            </span>
          </Link>

          {/* Desktop Navigation */}
          <nav ref={navRef} aria-label="Main" className="hidden lg:flex items-center gap-1 flex-1">
            <NavLink href="/factions" highlight>
              Factions
            </NavLink>

            <NavDropdown
              label="Game"
              open={openMenu === "features"}
              onToggle={() => toggleMenu("features")}
              align="left"
              panelClassName="w-56"
            >
              <div className="py-2">
                {GAME_LINKS.map((l) => (
                  <DropdownLink key={l.href} href={l.href} onNavigate={closeMenus}>
                    {l.label}
                  </DropdownLink>
                ))}
              </div>
            </NavDropdown>

            {PRIMARY_LINKS.map((l) => (
              <NavLink key={l.href} href={l.href}>
                {l.label}
              </NavLink>
            ))}
          </nav>

          {/* Actions */}
          <div className="hidden lg:flex items-center gap-2 shrink-0">
            {staff.isSuperuser && <NavLink href="/admin/superuser">👑 Superuser</NavLink>}
            {staff.isAdmin && <NavLink href="/admin">Admin</NavLink>}
            {staff.signedIn ? (
              <NavLink href="/profile">Profile</NavLink>
            ) : (
              // Signed out: a quiet way in. Once the demo is live the big
              // button below plays the demo, so this is the sign-up link.
              <DemoSignupButton
                placement="header-signup"
                signupOnly
                className="px-3 py-2 rounded-lg text-sm font-semibold text-cyan-300 hover:text-cyan-200 hover:bg-white/5 transition-colors whitespace-nowrap"
              >
                Sign up
              </DemoSignupButton>
            )}
            {staff.signedIn ? (
              <WishlistButton placement="header" className="btn-3d btn-3d-steam !py-2 !px-4 !text-sm" icon={false}>
                Wishlist on Steam
              </WishlistButton>
            ) : (
              <DemoSignupButton
                placement="header"
                className="btn-3d btn-3d-demo !py-2 !px-4 !text-sm whitespace-nowrap"
              />
            )}
          </div>

          {/* Mobile Menu Button */}
          <button
            id="menuBtn"
            className="lg:hidden p-2 rounded-lg border border-white/15 hover:border-white/30 transition-colors"
            aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
            aria-expanded={mobileMenuOpen}
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          >
            <div className="w-6 h-5 flex flex-col justify-between">
              <span className={`h-0.5 w-full bg-slate-200 rounded-full transition-all duration-300 ${mobileMenuOpen ? 'rotate-45 translate-y-2' : ''}`}></span>
              <span className={`h-0.5 w-full bg-slate-200 rounded-full transition-all duration-300 ${mobileMenuOpen ? 'opacity-0' : ''}`}></span>
              <span className={`h-0.5 w-full bg-slate-200 rounded-full transition-all duration-300 ${mobileMenuOpen ? '-rotate-45 -translate-y-2' : ''}`}></span>
            </div>
          </button>
        </div>
      </div>

      {/* Mobile menu */}
      <div
        className={`lg:hidden border-t border-white/10 bg-slate-950/95 backdrop-blur-xl transition-all duration-300 ${
          mobileMenuOpen
            ? "max-h-[calc(100vh-4rem)] overflow-y-auto opacity-100"
            : "max-h-0 opacity-0 overflow-hidden"
        }`}
      >
        <div className="max-w-7xl mx-auto px-4 py-5 space-y-6">
          <div className="space-y-3">
            {!staff.signedIn && (
              <DemoSignupButton placement="header-mobile" className="btn-3d btn-3d-demo w-full" />
            )}
            <WishlistButton placement="header-mobile" className="btn-3d btn-3d-steam w-full" icon={false}>
              Wishlist on Steam
            </WishlistButton>
            {!staff.signedIn && (
              <DemoSignupButton
                placement="header-mobile-signup"
                signupOnly
                className="btn-ghost w-full justify-center"
              >
                Create free account
              </DemoSignupButton>
            )}
          </div>

          <Link
            href="/factions"
            onClick={closeMobileMenu}
            className="flex items-center justify-between rounded-lg border border-cyan-400/40 bg-cyan-500/10 px-4 py-3 font-display font-semibold tracking-wide text-cyan-100 hover:bg-cyan-500/20 transition-colors"
          >
            Factions
            <span className="font-mono text-xs text-cyan-300/80">
              {factionLinks.length} · {liveFactionCount} live →
            </span>
          </Link>

          <MobileSection title="Game">
            {GAME_LINKS.map((l) => (
              <MobileNavLink key={l.href} href={l.href} onNavigate={closeMobileMenu}>
                {l.label}
              </MobileNavLink>
            ))}
          </MobileSection>

          <MobileSection title="Community">
            {PRIMARY_LINKS.map((l) => (
              <MobileNavLink key={l.href} href={l.href} onNavigate={closeMobileMenu}>
                {l.label}
              </MobileNavLink>
            ))}
            <MobileNavLink href="/profile" onNavigate={closeMobileMenu}>Profile</MobileNavLink>
            {staff.isAdmin && (
              <MobileNavLink href="/admin" onNavigate={closeMobileMenu}>Admin</MobileNavLink>
            )}
            {staff.isSuperuser && (
              <MobileNavLink href="/admin/superuser" onNavigate={closeMobileMenu}>👑 Superuser</MobileNavLink>
            )}
          </MobileSection>

        </div>
      </div>
    </header>
    </>
  );
}

function MobileSection({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between px-3 mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
        {title}
        {aside && <span className="font-mono normal-case tracking-normal">{aside}</span>}
      </div>
      <div className="space-y-0.5">{children}</div>
    </div>
  );
}

// Desktop dropdown trigger + panel. The trigger keeps the NavLink hover
// treatment; the panel sits under it, left-aligned or centred, and is
// clamped to the viewport so a wide panel never runs off either edge.
const PANEL_VIEWPORT_MARGIN = 16;

function NavDropdown({
  label,
  open,
  onToggle,
  align,
  panelClassName,
  children,
}: {
  label: string;
  open: boolean;
  onToggle: () => void;
  align: "left" | "center";
  panelClassName: string;
  children: React.ReactNode;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // Panel `left` in px relative to the trigger; measured before paint on open.
  const [panelLeft, setPanelLeft] = useState(0);

  useIsomorphicLayoutEffect(() => {
    if (!open) return;

    function place() {
      const wrap = wrapRef.current;
      const panel = panelRef.current;
      if (!wrap || !panel) return;
      const viewportWidth = document.documentElement.clientWidth;
      const trigger = wrap.getBoundingClientRect();
      const panelWidth = panel.offsetWidth;
      const wanted =
        align === "center"
          ? trigger.left + trigger.width / 2 - panelWidth / 2
          : trigger.left;
      const maxLeft = viewportWidth - PANEL_VIEWPORT_MARGIN - panelWidth;
      const clamped = Math.max(PANEL_VIEWPORT_MARGIN, Math.min(wanted, maxLeft));
      setPanelLeft(Math.round(clamped - trigger.left));
    }

    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, align]);

  return (
    <div className="relative" ref={wrapRef}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-haspopup="menu"
        className={`flex items-center gap-1 px-3 py-2 rounded-md text-[15px] font-medium transition-colors ${
          open ? "text-white bg-white/5" : "text-slate-300 hover:text-white hover:bg-white/5"
        }`}
      >
        {label}
        <svg
          className={`w-4 h-4 opacity-70 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {open && (
        <div
          ref={panelRef}
          role="menu"
          style={{ left: panelLeft }}
          className={`absolute top-full mt-2 ${panelClassName} bg-slate-900 border border-white/10 rounded-xl shadow-[0_16px_40px_rgba(0,0,0,0.6)] overflow-hidden`}
        >
          {children}
        </div>
      )}
    </div>
  );
}

function NavLink({
  href,
  children,
  highlight = false,
}: {
  href: string;
  children: React.ReactNode;
  /** The Factions entry: the header's lead item. */
  highlight?: boolean;
}) {
  const pathname = usePathname();
  const active = pathname === href || pathname?.startsWith(href + "/");
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`px-3 py-2 rounded-md text-[15px] font-medium transition-colors ${
        highlight
          ? `font-display font-semibold tracking-wide border ${
              active
                ? "text-white border-cyan-300/60 bg-cyan-500/15"
                : "text-cyan-100 border-cyan-400/30 hover:text-white hover:border-cyan-300/60 hover:bg-cyan-500/10"
            }`
          : active
          ? "text-white bg-white/5"
          : "text-slate-300 hover:text-white hover:bg-white/5"
      }`}
    >
      {children}
    </Link>
  );
}

function MobileNavLink({
  href,
  children,
  onNavigate,
}: {
  href: string;
  children: React.ReactNode;
  onNavigate?: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onNavigate}
      className="block px-3 py-2.5 rounded-md text-base text-slate-200 hover:text-white hover:bg-white/5 transition-colors"
    >
      {children}
    </Link>
  );
}

function DropdownLink({
  href,
  children,
  onNavigate,
}: {
  href: string;
  children: React.ReactNode;
  onNavigate?: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onNavigate}
      role="menuitem"
      className="block px-4 py-2 text-[15px] text-slate-300 hover:text-white hover:bg-white/5 transition-colors"
    >
      {children}
    </Link>
  );
}
