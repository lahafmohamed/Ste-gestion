import { Fragment, useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { Link, NavLink, Outlet, matchPath, useLocation } from "react-router-dom";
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
  IconFingerJoint,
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

// Familles de postes. Dans le tiroir, un filet les sépare. Dans l'en-tête,
// Production, Données et Finances se replient en menus (voir HeaderNav) : douze
// onglets à plat ne tenaient plus sur la tablette (304 px cachés à 1024) ni sur
// un portable 1280 (« Comptes » coupé), et trois modules en veille peuvent revenir.
type NavGroup = "pilotage" | "production" | "donnees" | "finances" | "admin";

type NavItem = {
  to: string;
  label: string;
  Icon: (p: IconProps) => JSX.Element;
  end: boolean;
  group: NavGroup;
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
    { to: "/", label: "Tableau de bord", Icon: IconDashboard, end: true, group: "pilotage" },
    {
      to: "/contracts",
      label: "Contrats",
      Icon: IconContract,
      end: false,
      group: "pilotage",
      perm: "contracts.view",
    },
    // La chaîne du parc, dans l'ordre où le bois la parcourt.
    {
      to: "/reception",
      label: "Réception",
      Icon: IconTruck,
      end: false,
      group: "production",
      perm: "reception.view",
    },
    {
      to: "/etalage",
      label: "Étalage",
      Icon: IconLogs,
      end: false,
      group: "production",
      perm: "etalage.view",
    },
    {
      to: "/debitage",
      label: "Débitage",
      Icon: IconSaw,
      end: false,
      group: "production",
      perm: "debitage.view",
    },
    {
      to: "/stock",
      label: "Stock",
      Icon: IconBox,
      end: false,
      group: "production",
      perm: "stock.view",
    },
    // Atelier de panneaux aboutés : stock à part, à côté du stock d'avivés.
    {
      to: "/finger-joint",
      label: "Finger joint",
      Icon: IconFingerJoint,
      end: false,
      group: "production",
      perm: "fingerjoint.view",
    },
    {
      to: "/ventes",
      label: "Ventes",
      Icon: IconSales,
      end: false,
      group: "production",
      enabled: FEATURES.sales,
      perm: "ventes.view",
    },
    {
      to: "/empotage",
      label: "Empotage",
      Icon: IconContainer,
      end: false,
      group: "production",
      perm: "empotage.view",
    },
    // Référentiel, hors chaîne de production : rangé après les postes.
    {
      to: "/camions",
      label: "Camions",
      Icon: IconFleet,
      end: false,
      group: "donnees",
      perm: "camions.view",
    },
    // Repli terrain : classeurs Excel saisis sans réseau, importés en une fois.
    {
      to: "/import",
      label: "Import",
      Icon: IconImport,
      end: false,
      group: "donnees",
      anyPerm: ["etalage.create", "debitage.create", "empotage.create"],
    },
    // Dépenses de tous les contrats : on règle par lot, d'un seul écran.
    // `depenses.view` seul (Visiteur) : la même liste, sans montants.
    // `caisse.view` seul (menuisier) : l'onglet Caisse menuiserie seulement.
    {
      to: "/depenses",
      label: "Dépenses",
      Icon: IconLedger,
      end: false,
      group: "finances",
      anyPerm: ["finances.view", "depenses.view", "caisse.view"],
    },
    // Ce qu'on doit à chaque compte (SODEFOR, Ibrahim…), tous contrats.
    {
      to: "/comptes",
      label: "Comptes",
      Icon: IconBalance,
      end: false,
      group: "finances",
      perm: "finances.view",
    },
    {
      to: "/compta",
      label: "Comptabilité",
      Icon: IconLedger,
      end: false,
      group: "finances",
      enabled: FEATURES.accounting,
      perm: "compta.view",
    },
    {
      to: "/rapport",
      label: "Rapport",
      Icon: IconReport,
      end: false,
      group: "finances",
      enabled: FEATURES.report,
      perm: "rapport.view",
    },
  ] satisfies NavEntry[]
).filter((n) => n.enabled !== false);

const ADMIN_NAV: NavItem[] = [
  {
    to: "/admin",
    // Même mot que dans le menu du compte (l'un disait « Admin », l'autre
    // « Administration »).
    label: "Administration",
    Icon: IconUsers,
    end: false,
    group: "admin",
    perm: "users.manage",
  },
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

// Poste courant dans une LISTE (tiroir, menus de famille, menu du compte) :
// aplat teck-200, nettement plus soutenu que le survol (pierre-100). Avant,
// accent-100 à 70 % et brand-100 étaient deux beiges presque égaux : on ne
// trouvait pas le poste courant d'un coup d'œil.
const NAV_ACTIVE = "bg-accent-200 text-accent-900 active:bg-accent-300";
const NAV_ICON = (active: boolean) => (active ? "text-accent-600" : "text-brand-500");

/** Ligne d'une liste de navigation (tiroir, menus de famille) : cible 44 px. */
const navRowCls = (active: boolean) =>
  // Anneau de focus intérieur : extérieur, il chevauchait la ligne voisine et
  // se faisait rogner par le bord du tiroir qui défile.
  `flex min-h-touch items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-500 ${
    active ? NAV_ACTIVE : "text-brand-600 hover:bg-brand-100 hover:text-brand-900 active:bg-brand-200"
  }`;

// Poste courant dans la BARRE (à partir de lg) : un filet teck de 2 px posé
// sur le bord bas de l'en-tête, plus d'aplat. L'aplat beige ressemblait au
// survol et à la surface du bouton « + Contrat » voisin : trois formes
// arrondies pour une destination, un état et une action. Le filet ne
// ressemble à rien d'autre dans la barre. (Un anneau autour de l'onglet a été
// essayé : il passait pour un bouton.)
// La cible couvre toute la hauteur de l'en-tête (56 px, 48 en `short`) pour
// que le filet tombe sur son bord ; la pastille visible (survol, appui,
// focus) garde ses 36 px. Même graisse dans tous les états : rien ne change
// de largeur.
const BAR_TARGET =
  "group relative flex h-header shrink-0 items-center outline-none short:h-header-sm";
// États de la pastille, partagés avec le déclencheur du compte.
const BAR_PILL_STATES =
  "rounded-lg motion-safe:transition-[background-color,color,transform] motion-safe:duration-150 motion-safe:ease-out group-active:bg-brand-200 motion-safe:group-active:scale-[0.97] group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-accent-500";
const barPillCls = (current: boolean, open = false) =>
  `flex h-9 items-center gap-1.5 whitespace-nowrap px-2.5 text-sm font-medium ${BAR_PILL_STATES} ${
    open ? "bg-brand-100" : "group-hover:bg-brand-100"
  } ${current || open ? "text-brand-900" : "text-brand-600 group-hover:text-brand-900"}`;

/** Filet du poste courant, sur le bord bas de l'en-tête. */
function CurrentMark() {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-x-2.5 bottom-0 h-0.5 rounded-t-full bg-accent-500"
    />
  );
}

/** Filet court entre deux familles de la barre. */
function BarRule({ className = "" }: { className?: string }) {
  return <span aria-hidden className={`mx-1.5 h-5 w-px shrink-0 bg-brand-200 ${className}`} />;
}

const isCurrent = (n: Pick<NavItem, "to" | "end">, pathname: string) =>
  matchPath({ path: n.to, end: n.end }, pathname) !== null;

/** L'entrée ouvre une nouvelle famille — calculé sur la liste DÉJÀ filtrée par
 *  les droits : un rôle sans finances n'a ni filet orphelin ni filet doublé. */
const opensGroup = (nav: NavItem[], i: number) => i > 0 && nav[i].group !== nav[i - 1].group;

// Liste verticale (drawer) : mêmes familles que l'en-tête, séparées par un
// filet — pas de titres de section, qui coûteraient une ligne chacun sur un
// téléphone où les dernières entrées passent déjà sous le pli.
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
        {nav.map((n, i) => (
          <Fragment key={n.to}>
            {opensGroup(nav, i) && <hr aria-hidden className="mx-3 my-1.5 border-brand-100" />}
            <NavLink
              to={n.to}
              end={n.end}
              onClick={onNavigate}
              className={({ isActive }) => navRowCls(isActive)}
            >
              {({ isActive }) => (
                <>
                  <n.Icon width={20} height={20} className={`shrink-0 ${NAV_ICON(isActive)}`} />
                  {n.label}
                </>
              )}
            </NavLink>
          </Fragment>
        ))}
      </nav>
      {user && (
        <div className="mt-2 border-t border-brand-100 pt-3 short:pt-1">
          {/* Téléphone en paysage : l'identité cède sa place aux liens (le nom
              reste dans le menu du compte de l'en-tête). */}
          <div className="flex items-center gap-3 px-2 short:hidden">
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

// Lien direct de la barre : Pilotage, chaîne du parc dépliée (2xl), famille
// réduite à un seul poste par les droits.
function BarLink({ item }: { item: NavItem }) {
  return (
    <NavLink to={item.to} end={item.end} className={BAR_TARGET}>
      {({ isActive }) => (
        <>
          <span className={barPillCls(isActive)}>{item.label}</span>
          {isActive && <CurrentMark />}
        </>
      )}
    </NavLink>
  );
}

// Famille repliée (Production, Données, Finances) : un bouton qui déplie la
// liste de ses postes. Motif « disclosure » (bouton + aria-expanded, liens
// ordinaires dans le panneau) et non role="menu" : ce sont des liens de
// navigation, qui gardent aria-current. Fermée, la famille du poste courant
// porte le filet teck ; le nom du poste est le titre de la page, juste
// dessous. L'écrire aussi dans le bouton (« Production › Stock ») élargissait
// le bouton et poussait de 60 à 100 px les familles suivantes à chaque
// changement de page.
function FamilyMenu({
  label,
  items,
  className = "",
}: {
  label: string;
  items: NavItem[];
  className?: string;
}) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // Ouverture à la flèche bas : le focus entre dans la liste une fois rendue.
  const focusOnOpen = useRef(false);
  const panelId = useId();
  const current = items.find((n) => isCurrent(n, pathname));

  const panelLinks = () => [...(panelRef.current?.querySelectorAll<HTMLAnchorElement>("a") ?? [])];
  const focusCurrentLink = () => {
    const links = panelLinks();
    (links.find((a) => a.getAttribute("aria-current") === "page") ?? links[0])?.focus();
  };

  // Changement de page (lien du panneau, retour arrière) : on referme.
  useEffect(() => setOpen(false), [pathname]);

  useEffect(() => {
    if (!open) return;
    if (focusOnOpen.current) {
      focusOnOpen.current = false;
      focusCurrentLink();
    }
    // Échap referme et rend le focus au bouton. Un clic ou un toucher hors de
    // la famille referme : ouvrir une autre famille ferme donc celle-ci.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    // Fenêtre élargie au-delà de 2xl : le bouton de Production disparaît
    // (chaîne dépliée), son panneau ne doit pas rester ouvert en coulisse.
    const onResize = () => {
      if (!triggerRef.current?.getClientRects().length) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  // Flèches : bas depuis le bouton entre dans la liste (l'ouvre au besoin) ;
  // haut, bas, début, fin y circulent. Tab reste le parcours normal.
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    if (e.target === triggerRef.current) {
      if (e.key !== "ArrowDown") return;
      e.preventDefault();
      if (open) focusCurrentLink();
      else {
        focusOnOpen.current = true;
        setOpen(true);
      }
      return;
    }
    const links = panelLinks();
    const i = links.indexOf(document.activeElement as HTMLAnchorElement);
    if (i < 0) return;
    e.preventDefault();
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? links.length - 1
          : (i + (e.key === "ArrowDown" ? 1 : -1) + links.length) % links.length;
    links[next].focus();
  };

  return (
    <div
      ref={wrapRef}
      className={`relative shrink-0 ${className}`}
      onKeyDown={onKeyDown}
      // Le focus part sur un autre élément (Tab après le dernier lien) : on
      // referme. Sans cible (focus rendu au document), on laisse faire le
      // clic dehors : au toucher, ce blur précède le clic sur un lien du
      // panneau, qui disparaîtrait avant d'être suivi.
      onBlur={(e) => {
        const to = e.relatedTarget as Node | null;
        if (open && to && !e.currentTarget.contains(to)) setOpen(false);
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        className={BAR_TARGET}
      >
        <span className={barPillCls(current !== undefined, open)}>
          {label}
          {current && <span className="sr-only">, page actuelle : {current.label}</span>}
          <IconChevronDown
            width={16}
            height={16}
            strokeWidth={2}
            className={`-mr-0.5 shrink-0 text-brand-500 motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out ${
              open ? "-rotate-180" : ""
            }`}
          />
        </span>
        {current && <CurrentMark />}
      </button>

      {open && (
        <div
          ref={panelRef}
          id={panelId}
          // Hauteur plafonnée : sur un écran bas, la liste défile au lieu de
          // passer sous le bord de la fenêtre.
          className="scrollbar-thin absolute left-0 top-full z-overlay mt-1 flex max-h-[calc(100dvh-4.5rem)] w-56 origin-top-left flex-col gap-0.5 overflow-y-auto overscroll-contain rounded-2xl bg-white p-2 shadow-popover motion-safe:animate-pop-in"
        >
          {items.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              // Le panneau se ferme ; le focus revient au bouton au lieu de
              // tomber au début du document.
              onClick={() => {
                setOpen(false);
                triggerRef.current?.focus({ preventScroll: true });
              }}
              className={({ isActive }) => navRowCls(isActive)}
            >
              {({ isActive }) => (
                <>
                  <n.Icon width={20} height={20} className={`shrink-0 ${NAV_ICON(isActive)}`} />
                  {n.label}
                </>
              )}
            </NavLink>
          ))}
        </div>
      )}
    </div>
  );
}

// Familles repliables de la barre, dans l'ordre de l'en-tête.
const BAR_FAMILIES: { group: NavGroup; label: string }[] = [
  { group: "production", label: "Production" },
  { group: "donnees", label: "Données" },
  { group: "finances", label: "Finances" },
];

// Navigation de l'en-tête, à partir de lg (en dessous, le tiroir la porte).
// Pilotage reste en liens directs ; Production, Données et Finances se
// replient en menus. À 1024 (tablette du parc, au doigt) la barre tient en
// cinq repères, sans rangée qui défile ni onglet caché, et garde de la marge
// pour les trois modules en veille. À partir de 2xl (1536 : portable 1920 à
// 125 %), la chaîne du parc se déplie en liens directs, un geste de moins
// sur les trajets Réception → Empotage. Données et Finances restent repliées :
// quinze liens à plat ne tiennent qu'au-delà de ~1700 px. Une famille réduite
// à un seul poste par les droits devient un lien simple, pas un menu d'une
// ligne. Les filets séparent les familles présentes.
// Plus d'icônes dans la barre : elles vivent dans les menus et le tiroir.
function HeaderNav({ nav }: { nav: NavItem[] }) {
  const pilotage = nav.filter((n) => n.group === "pilotage");
  const families = BAR_FAMILIES.map((f) => ({
    ...f,
    items: nav.filter((n) => n.group === f.group),
  })).filter((f) => f.items.length > 0);

  return (
    <nav
      aria-label="Navigation principale"
      className="ml-3 hidden min-w-0 flex-1 items-center gap-0.5 lg:flex"
    >
      {pilotage.map((n) => (
        <BarLink key={n.to} item={n} />
      ))}
      {pilotage.length > 0 && families.length > 0 && <BarRule />}
      {families.map((f, i) => {
        const prev = families[i - 1];
        // Filet entre deux familles, sauf entre deux menus : leurs chevrons
        // les séparent déjà. La chaîne du parc n'est un menu que sous 2xl.
        // Deux familles aplaties (Visiteur : Camions, Dépenses) se lisaient
        // sinon comme un seul groupe.
        const rule = !prev ? null : prev.items.length > 1 && f.items.length > 1 ? (
          prev.group === "production" && <BarRule className="hidden 2xl:block" />
        ) : (
          <BarRule />
        );
        let body: ReactNode;
        if (f.items.length === 1) body = <BarLink item={f.items[0]} />;
        else if (f.group !== "production") body = <FamilyMenu label={f.label} items={f.items} />;
        else
          body = (
            <>
              <FamilyMenu label={f.label} items={f.items} className="2xl:hidden" />
              <div className="hidden items-center gap-0.5 2xl:flex">
                {f.items.map((n) => (
                  <BarLink key={n.to} item={n} />
                ))}
              </div>
            </>
          );
        return (
          <Fragment key={f.group}>
            {rule}
            {body}
          </Fragment>
        );
      })}
    </nav>
  );
}

// Actions du compte repliées derrière un seul déclencheur — c'est ce qui rend
// à la navigation la largeur qu'elles occupaient sur la ligne du logo.
// « + Contrat » reste dehors : c'est l'action que le bureau répète, l'enterrer
// d'un cran la punirait. « Contrats » n'y figure plus : c'est un onglet (et
// une ligne du tiroir), le menu le répétait à toutes les largeurs.
function ActionsMenu({ user }: { user: ReturnType<typeof getUser> }) {
  const can = useCan();
  // Sur /admin, aucun poste de la barre n'est courant : le filet passe sous
  // le compte, qui mène à l'administration.
  const { pathname } = useLocation();
  const onAdmin = matchPath("/admin/*", pathname) !== null;
  const [open, setOpen] = useState(false);
  // Changement de page (Administration, retour arrière) : on referme.
  useEffect(() => setOpen(false), [pathname]);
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

  const itemBase =
    "flex min-h-touch w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-500";
  const itemRest = "text-brand-700 hover:bg-brand-100 hover:text-brand-900 active:bg-brand-200";

  return (
    // Pleine hauteur d'en-tête : le filet de /admin tombe sur son bord bas, et
    // le menu s'ouvre à la même hauteur que ceux des familles.
    <div
      ref={wrapRef}
      className="relative shrink-0"
      // Le focus part ailleurs (Maj+Tab vers une famille) : on referme, sinon
      // deux panneaux restaient ouverts au clavier.
      onBlur={(e) => {
        const to = e.relatedTarget as Node | null;
        if (open && to && !e.currentTarget.contains(to)) setOpen(false);
      }}
    >
      {/* Même construction que les familles : cible pleine hauteur (le filet
          de /admin tombe sur le bord bas, le menu s'ouvre à leur hauteur),
          pastille de 36 px pour le survol, l'appui et le focus. */}
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        // Le nom disparaît sous 2xl : le libellé accessible doit rester, lui.
        aria-label={`${user ? `Menu de ${user.name}` : "Menu"}${
          onAdmin ? ", page actuelle : Administration" : ""
        }`}
        className={BAR_TARGET}
      >
        <span
          className={`flex h-9 items-center gap-2 pl-1 pr-1.5 text-sm font-medium text-brand-700 ${BAR_PILL_STATES} ${
            open ? "bg-brand-100" : "group-hover:bg-brand-100"
          }`}
        >
          {user ? <Avatar name={user.name} /> : null}
          {/* Le nom réapparaît à partir de 2xl, où la place existe même avec
              la chaîne du parc dépliée. Il reste dans l'en-tête du menu
              déroulé et dans le libellé accessible. */}
          <span className="hidden max-w-[8rem] truncate 2xl:inline">{user?.name ?? "Compte"}</span>
          <IconChevronDown
            width={16}
            height={16}
            strokeWidth={2}
            className={`shrink-0 text-brand-500 motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out ${
              open ? "-rotate-180" : ""
            }`}
          />
        </span>
        {onAdmin && <CurrentMark />}
      </button>

      {open && (
        <div
          id={menuId}
          className="absolute right-0 top-full z-overlay mt-1 w-60 origin-top-right rounded-2xl bg-white p-2 shadow-popover motion-safe:animate-pop-in"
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
          {can("users.manage") && (
            <NavLink
              to="/admin"
              onClick={() => {
                setOpen(false);
                triggerRef.current?.focus({ preventScroll: true });
              }}
              className={({ isActive }) => `${itemBase} ${isActive ? NAV_ACTIVE : itemRest}`}
            >
              {({ isActive }) => (
                <>
                  <IconUsers width={18} height={18} className={NAV_ICON(isActive)} />
                  Administration
                </>
              )}
            </NavLink>
          )}
          {user && (
            <button type="button" onClick={logout} className={`${itemBase} ${itemRest}`}>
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
  // Barre de l'en-tête : les postes seulement, l'administration vit dans le
  // menu du compte. Le tiroir mobile, vertical, garde tout.
  const tabs = NAV.filter(visible);
  const nav = [...NAV, ...ADMIN_NAV].filter(visible);
  const canCreateContract = can("contracts.create");
  const [menuOpen, setMenuOpen] = useState(false);
  const burgerRef = useRef<HTMLButtonElement>(null);
  const logoRef = useRef<HTMLAnchorElement>(null);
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
      // Tablette tournée en paysage : le hamburger est masqué à partir de lg,
      // le focus va au logo plutôt que de retomber au début du document.
      if (burger?.getClientRects().length) burger.focus({ preventScroll: true });
      else logoRef.current?.focus({ preventScroll: true });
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
          {/* min-h-touch : 44 px de cible (le lien faisait 32 px de haut). */}
          <Link
            ref={logoRef}
            to="/"
            className="flex min-h-touch items-center rounded-lg px-1 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 active:bg-brand-200"
          >
            <img src="/logo-ste-mark.png" alt="STE — Sustainable Teck Exports" className="h-6 w-auto" />
          </Link>
        </div>

        <HeaderNav nav={tabs} />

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
