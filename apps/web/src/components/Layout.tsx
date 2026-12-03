import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { USER_ROLE_LABELS, type Permission } from "@ste/shared";
import { clearSession, getUser, useCan, useUser } from "../lib/auth";
import { FEATURES } from "../lib/features";
import { buttonCls } from "./ui/Button";
import { OfflineBanner, UpdateBanner } from "./AppBanners";
import {
  IconBalance,
  IconBox,
  IconChevronDown,
  IconContainer,
  IconContract,
  IconDashboard,
  IconFleet,
  IconImport,
  IconLedger,
  IconLogout,
  IconLogs,
  IconMenu,
  IconPlus,
  IconReport,
  IconSales,
  IconSaw,
  IconTruck,
  IconUsers,
  IconX,
  type IconProps,
} from "./icons";

type NavItem = {
  to: string;
  label: string;
  Icon: (p: IconProps) => JSX.Element;
  end: boolean;
  /** Permission « Voir » du module ; absente = visible pour tout connecté. */
  perm?: Permission;
  /** Variante : visible si l'utilisateur a AU MOINS UNE de ces permissions. */
  anyPerm?: Permission[];
};

type NavEntry = NavItem & { enabled?: boolean };

// Entrées gardées par le « Voir » de chaque module : un compte sans la
// permission ne voit pas le poste (la route redirige aussi, l'API refuse).
const NAV: NavItem[] = (
  [
    { to: "/", label: "Tableau de bord", Icon: IconDashboard, end: true },
    { to: "/contracts", label: "Contrats", Icon: IconContract, end: false, perm: "contracts.view" },
    { to: "/reception", label: "Réception", Icon: IconTruck, end: false, perm: "reception.view" },
    { to: "/etalage", label: "Étalage", Icon: IconLogs, end: false, perm: "etalage.view" },
    { to: "/debitage", label: "Débitage", Icon: IconSaw, end: false, perm: "debitage.view" },
    { to: "/stock", label: "Stock", Icon: IconBox, end: false, perm: "stock.view" },
    {
      to: "/ventes",
      label: "Ventes",
      Icon: IconSales,
      end: false,
      enabled: FEATURES.sales,
      perm: "ventes.view",
    },
    { to: "/empotage", label: "Empotage", Icon: IconContainer, end: false, perm: "empotage.view" },
    // Référentiel, hors chaîne de production : rangé après les postes.
    { to: "/camions", label: "Camions", Icon: IconFleet, end: false, perm: "camions.view" },
    // Repli terrain : classeurs Excel saisis sans réseau, importés en une fois.
    {
      to: "/import",
      label: "Import",
      Icon: IconImport,
      end: false,
      anyPerm: ["etalage.create", "debitage.create", "empotage.create"],
    },
    // Dépenses de tous les contrats : on règle par lot, d'un seul écran.
    // `depenses.view` seul (Visiteur) : la même liste, sans montants.
    {
      to: "/depenses",
      label: "Dépenses",
      Icon: IconLedger,
      end: false,
      anyPerm: ["finances.view", "depenses.view"],
    },
    // Ce qu'on doit à chaque compte (SODEFOR, Ibrahim…), tous contrats.
    { to: "/comptes", label: "Comptes", Icon: IconBalance, end: false, perm: "finances.view" },
    {
      to: "/compta",
      label: "Comptabilité",
      Icon: IconLedger,
      end: false,
      enabled: FEATURES.accounting,
      perm: "compta.view",
    },
    {
      to: "/rapport",
      label: "Rapport",
      Icon: IconReport,
      end: false,
      enabled: FEATURES.report,
      perm: "rapport.view",
    },
  ] satisfies NavEntry[]
).filter((n) => n.enabled !== false);

const ADMIN_NAV: NavItem[] = [
  { to: "/admin", label: "Admin", Icon: IconUsers, end: false, perm: "users.manage" },
];

function logout() {
  clearSession();
  window.location.href = "/";
}

/** Initiales du compte — pastille d'identité dans l'en-tête et le drawer. */
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1][0] ?? "") : "";
  return (first + last).toUpperCase() || "?";
}

function Avatar({ name, size = "sm" }: { name: string; size?: "sm" | "md" }) {
  return (
    <span
      aria-hidden
      className={`flex shrink-0 select-none items-center justify-center rounded-full bg-accent-500 font-semibold text-white shadow-btn ${
        size === "md" ? "size-10 text-sm" : "size-7 text-xs"
      }`}
    >
      {initials(name)}
    </span>
  );
}

// Liste verticale (drawer) : la ligne active est une pastille teck claire, son
// icône prend l'accent. Même vocabulaire que les onglets de l'en-tête.
function NavList({
  nav,
  user,
  onNavigate,
}: {
  nav: NavItem[];
  user: ReturnType<typeof getUser>;
  onNavigate?: () => void;
}) {
  return (
    <>
      <nav aria-label="Navigation" className="flex flex-1 flex-col gap-0.5 overflow-y-auto">
        {nav.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.end}
            onClick={onNavigate}
            className={({ isActive }) =>
              // min-h-touch : cible tactile 44px (le drawer se navigue au pouce).
              `flex min-h-touch items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 ${
                isActive
                  ? "bg-accent-100/70 text-accent-800"
                  : "text-brand-600 hover:bg-brand-100 hover:text-brand-900 active:bg-brand-200"
              }`
            }
          >
            {({ isActive }) => (
              <>
                <n.Icon
                  width={20}
                  height={20}
                  className={`shrink-0 ${isActive ? "text-accent-600" : "text-brand-500"}`}
                />
                {n.label}
              </>
            )}
          </NavLink>
        ))}
      </nav>
      {user && (
        <div className="mt-2 border-t border-brand-100 pt-3">
          <div className="flex items-center gap-3 px-2">
            <Avatar name={user.name} size="md" />
            <div className="min-w-0">
              <div className="truncate text-sm font-medium text-brand-900">{user.name}</div>
              <div className="truncate text-xs text-brand-500">{USER_ROLE_LABELS[user.role]}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={logout}
            className="mt-2 flex min-h-touch w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-brand-600 transition-colors hover:bg-brand-100 hover:text-brand-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 active:bg-brand-200"
          >
            <IconLogout width={20} height={20} className="shrink-0 text-brand-500" />
            Déconnexion
          </button>
        </div>
      )}
    </>
  );
}

// Onglets de navigation principaux — dans l'en-tête, sur la ligne du logo, à
// partir de lg. En dessous c'est le drawer qui porte la navigation : les neuf
// postes ne tiennent pas à côté de la marque et des actions sans défiler.
// Entre lg et `navicons` (1720 px) seuls les libellés s'affichent : des icônes
// maison seules ne se devinent pas, un mot si. L'icône s'ajoute au libellé
// quand la place existe (onze onglets avec icônes débordaient à 1536 px).
// `className` porte le display : deux utilitaires de display dans la même
// classe ne se départageraient pas de façon fiable.
// Cible : le lien fait 44px de haut (tablette paysage = lg, pilotée au doigt),
// la pastille visible garde ses 36px — l'en-tête ne s'alourdit pas.
function NavTabs({ nav, className }: { nav: NavItem[]; className: string }) {
  return (
    <nav
      // scroll-fade-x : quand la rangée déborde (petit portable, modules en
      // plus), le bord s'estompe du côté où il reste des onglets au lieu de
      // couper un libellé net. Même repère que les Tabs des fiches.
      className={`scrollbar-none scroll-fade-x items-center gap-0.5 overflow-x-auto ${className}`}
      aria-label="Navigation principale"
    >
      {nav.map((n) => (
        <NavLink
          key={n.to}
          to={n.to}
          end={n.end}
          title={n.label}
          className="group flex h-11 shrink-0 items-center rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-500"
        >
          {({ isActive }) => (
            <span
              className={`flex h-9 items-center gap-2 whitespace-nowrap rounded-lg px-2 text-sm font-medium transition-colors 2xl:px-2.5 ${
                isActive
                  ? "bg-accent-100/70 text-accent-800"
                  : "text-brand-600 group-hover:bg-brand-100 group-hover:text-brand-900 group-active:bg-brand-200"
              }`}
            >
              <n.Icon
                width={20}
                height={20}
                className={`hidden shrink-0 navicons:block ${isActive ? "text-accent-600" : "text-brand-500"}`}
              />
              {n.label}
            </span>
          )}
        </NavLink>
      ))}
    </nav>
  );
}

// Actions du compte repliées derrière un seul déclencheur — c'est ce qui rend
// à la navigation la largeur qu'elles occupaient sur la ligne du logo.
// « + Contrat » reste dehors : c'est l'action que le bureau répète, l'enterrer
// d'un cran la punirait.
function ActionsMenu({ user }: { user: ReturnType<typeof getUser> }) {
  const can = useCan();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  // Échap et clic dehors referment ; le focus revient au déclencheur, sinon il
  // repart au début du document et la tabulation recommence tout l'en-tête.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  const itemCls =
    "flex min-h-touch w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-medium text-brand-700 transition-colors hover:bg-brand-100 hover:text-brand-900 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-500 active:bg-brand-200";

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        // Le nom disparaît sous md : le libellé accessible doit rester, lui.
        aria-label={user ? `Menu de ${user.name}` : "Menu"}
        className={`flex min-h-touch items-center gap-2 rounded-lg py-1 pl-1 pr-1.5 text-sm font-medium text-brand-700 transition-colors hover:bg-brand-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 active:bg-brand-200 ${
          open ? "bg-brand-100" : ""
        }`}
      >
        {user ? <Avatar name={user.name} /> : null}
        {/* Le nom réapparaît à partir de 2xl : entre lg et 2xl, ces 110px
            manquent à la rangée d'onglets (petit portable 1366px). Il reste
            dans l'en-tête du menu déroulé et dans le libellé accessible. */}
        <span className="hidden max-w-[8rem] truncate 2xl:inline">{user?.name ?? "Compte"}</span>
        <IconChevronDown
          width={16}
          height={16}
          strokeWidth={2}
          className={`shrink-0 text-brand-500 transition-transform duration-150 ease-out ${
            open ? "-rotate-180" : ""
          }`}
        />
      </button>

      {open && (
        <div
          id={menuId}
          className="absolute right-0 top-full z-overlay mt-2 w-60 origin-top-right rounded-2xl bg-white p-2 shadow-popover motion-safe:animate-pop-in"
        >
          {user && (
            <div className="mb-1 flex items-center gap-3 border-b border-brand-100 px-2 pb-3 pt-1.5">
              <Avatar name={user.name} size="md" />
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-brand-900">{user.name}</div>
                <div className="truncate text-xs text-brand-500">
                  {USER_ROLE_LABELS[user.role]}
                </div>
              </div>
            </div>
          )}
          {can("contracts.view") && (
            <Link to="/contracts" onClick={() => setOpen(false)} className={itemCls}>
              <IconContract width={18} height={18} className="text-brand-500" />
              Contrats
            </Link>
          )}
          {can("users.manage") && (
            <Link to="/admin" onClick={() => setOpen(false)} className={itemCls}>
              <IconUsers width={18} height={18} className="text-brand-500" />
              Administration
            </Link>
          )}
          {user && (
            <button type="button" onClick={logout} className={itemCls}>
              <IconLogout width={18} height={18} className="text-brand-500" />
              Déconnexion
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default function Layout() {
  const user = useUser();
  const can = useCan();
  const visible = (n: NavItem) =>
    (!n.perm || can(n.perm)) && (!n.anyPerm || n.anyPerm.some((p) => can(p)));
  // Onglets de l'en-tête : les postes seulement — l'administration vit dans le
  // menu du compte (dix onglets ne tiennent plus sur la ligne du logo). Le
  // tiroir mobile, vertical, garde tout.
  const tabs = NAV.filter(visible);
  const nav = [...NAV, ...ADMIN_NAV].filter(visible);
  const canCreateContract = can("contracts.create");
  const [menuOpen, setMenuOpen] = useState(false);
  const burgerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // Tiroir fermé = inerte (propriété DOM : React 18 ne connaît pas l'attribut).
  useEffect(() => {
    if (drawerRef.current) drawerRef.current.inert = !menuOpen;
  }, [menuOpen]);
  // Sur /contracts, la page a déjà son propre bouton de création : deux boutons
  // pour la même action à quelques centimètres l'un de l'autre.
  const onContracts = useLocation().pathname === "/contracts";
  // Tablette tournée en paysage tiroir ouvert : à partir de lg le tiroir est
  // masqué — le laisser « ouvert » garderait la page inerte et figée.
  useEffect(() => {
    if (!menuOpen) return;
    const mq = window.matchMedia("(min-width: 1024px)");
    const onChange = () => mq.matches && setMenuOpen(false);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [menuOpen]);
  // Drawer ouvert : fond figé (sinon la page défile derrière le voile) + Échap.
  useEffect(() => {
    if (!menuOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    // Page voilée inerte : la tabulation reste dans le tiroir (sinon elle file
    // vers des liens cachés sous le voile).
    const behind = [headerRef.current, contentRef.current];
    for (const el of behind) if (el) el.inert = true;
    // Focus dans le tiroir à l'ouverture, rendu au bouton qui l'a ouvert.
    closeRef.current?.focus();
    const burger = burgerRef.current;
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
      // Lever l'inertie AVANT de rendre le focus : un élément inerte le refuse.
      for (const el of behind) if (el) el.inert = false;
      burger?.focus({ preventScroll: true });
    };
  }, [menuOpen]);
  return (
    <div className="min-h-dvh bg-ground text-brand-900">
      {/* Clavier : premier arrêt de tabulation, saute l'en-tête et la nav. */}
      <a
        href="#contenu"
        className="sr-only z-overlay rounded-lg bg-white px-4 py-2.5 text-sm font-medium text-brand-900 shadow-popover focus:not-sr-only focus:fixed focus:left-3 focus:top-2 focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-accent-500"
      >
        Aller au contenu
      </a>
      {/* En-tête STE — une seule rangée, à toutes les tailles d'écran :
          marque, navigation des postes (à partir de lg), actions. Blanc
          plein, séparé de la page par une ombre courte (pas de trait dur). */}
      <header
        ref={headerRef}
        className="fixed inset-x-0 top-0 z-header flex h-header items-center gap-2 bg-white px-4 shadow-header short:h-header-sm"
      >
        <div className="flex shrink-0 items-center gap-1">
          {/* Sous lg, la navigation vit dans le drawer : c'est ce bouton qui l'ouvre. */}
          <button
            type="button"
            ref={burgerRef}
            onClick={() => setMenuOpen(true)}
            aria-label="Ouvrir le menu"
            aria-expanded={menuOpen}
            aria-controls="tiroir-nav"
            className="-ml-2.5 flex size-11 items-center justify-center rounded-lg text-brand-600 transition-colors hover:bg-brand-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 active:bg-brand-200 lg:hidden"
          >
            <IconMenu width={24} height={24} strokeWidth={2} />
          </button>
          {/* Marque compacte : le logo complet (filets + tagline) est illisible
              à 32px. Sans mot-repère à côté — la largeur qu'il prenait revient
              à la navigation, et le logo dit déjà STE. */}
          <Link
            to="/"
            className="flex items-center rounded-lg px-1 py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500"
          >
            <img src="/logo-ste-mark.png" alt="STE — Sustainable Teck Exports" className="h-6 w-auto" />
          </Link>
        </div>

        {/* flex-1 + min-w-0 : la nav prend la place restante et défile (barre
            masquée) plutôt que de pousser les actions hors de l'écran. */}
        <NavTabs nav={tabs} className="ml-3 hidden min-w-0 flex-1 lg:flex" />

        {/* ml-auto sous lg : sans la nav pour occuper le milieu, les actions
            doivent être poussées à droite elles-mêmes. */}
        <div className="ml-auto flex shrink-0 items-center gap-2 lg:ml-0">
          {/* Bouton secondaire : présent sur chaque page, il ne doit pas
              voler la vedette à l'action principale de la page (« Nouveau
              bon », « Camion arrivé »…) — un seul bouton teck plein à l'écran. */}
          {!onContracts && canCreateContract && (
            <Link to="/contracts?nouveau=1" className={buttonCls("secondary", "sm")}>
              <IconPlus width={16} height={16} className="-ml-0.5" />
              Contrat
            </Link>
          )}
          <ActionsMenu user={user} />
        </div>
      </header>

      {/* Drawer mobile (sous lg — même seuil que le bouton qui l'ouvre) */}
      {/* Fermé, le tiroir reste dans le DOM (transition) mais devient inerte :
          ni tabulation ni lecteur d'écran n'atteignent ses liens hors écran. */}
      <div
        ref={drawerRef}
        id="tiroir-nav"
        className={`fixed inset-0 z-overlay lg:hidden ${menuOpen ? "" : "pointer-events-none"}`}
      >
        <div
          onClick={() => setMenuOpen(false)}
          aria-hidden="true"
          className={`absolute inset-0 bg-brand-950/50 transition-opacity duration-200 motion-reduce:transition-none ${
            menuOpen ? "opacity-100" : "opacity-0"
          }`}
        />
        <aside
          role="dialog"
          aria-modal={menuOpen || undefined}
          aria-label="Menu de navigation"
          className={`absolute inset-y-0 left-0 flex w-72 max-w-[85%] flex-col bg-white px-3 pb-[calc(1rem_+_env(safe-area-inset-bottom))] pt-[calc(0.75rem_+_env(safe-area-inset-top))] shadow-dialog transition-transform duration-200 ease-out motion-reduce:transition-none ${
            // Fermé : poussé au-delà de sa propre ombre, sinon la portée de
            // shadow-dialog dessinait un liseré gris le long du bord gauche.
            menuOpen ? "translate-x-0" : "-translate-x-[calc(100%+3rem)]"
          }`}
        >
          <div className="mb-3 flex items-center justify-between px-1">
            <img src="/logo-ste-mark.png" alt="STE — Sustainable Teck Exports" className="h-5 w-auto" />
            <button
              type="button"
              ref={closeRef}
              onClick={() => setMenuOpen(false)}
              aria-label="Fermer le menu"
              className="-mr-1 flex size-11 items-center justify-center rounded-lg text-brand-500 transition-colors hover:bg-brand-100 hover:text-brand-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 active:bg-brand-200"
            >
              <IconX width={22} height={22} strokeWidth={2} />
            </button>
          </div>
          <NavList nav={nav} user={user} onNavigate={() => setMenuOpen(false)} />
        </aside>
      </div>

      {/* Contenu */}
      <div ref={contentRef} className="pt-header short:pt-header-sm">
        {/* État réseau et mise à jour : sous l'en-tête fixe, au-dessus de la
            page — jamais par-dessus la zone de saisie. */}
        <UpdateBanner />
        <OfflineBanner />
        <main id="contenu" tabIndex={-1} className="pb-[calc(2rem_+_env(safe-area-inset-bottom))] outline-none">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

// En-tête de page (titre + sélecteur/actions à droite). Dans la colonne de
// contenu, sur le fond papier : plus de bandeau blanc sous l'en-tête fixe —
// deux barres empilées alourdissaient chaque page.
export function PageHeader({
  title,
  subtitle,
  right,
  wide = true,
}: {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  /** Colonne large (72rem) — même largeur que le contenu qui suit ; « dash » = 96rem (tableau de bord). */
  wide?: boolean | "dash";
}) {
  return (
    <div
      className={`mx-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 pt-6 short:pt-3 ${
        wide === "dash" ? "max-w-page-dash" : wide ? "max-w-page-wide" : "max-w-page"
      }`}
    >
      <div className="min-w-0">
        <h1 className="text-title font-semibold tracking-tight text-brand-900">{title}</h1>
        {/* Téléphone en paysage : le sous-titre coûte une ligne de saisie. */}
        {subtitle && <p className="mt-1 text-sm text-brand-600 short:hidden">{subtitle}</p>}
      </div>
      {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
    </div>
  );
}
