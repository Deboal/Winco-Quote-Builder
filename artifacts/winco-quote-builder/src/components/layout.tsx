import { Link, useLocation } from "wouter";
import { useAuth } from "@/lib/auth";
import { 
  LayoutDashboard, 
  FileText, 
  Calculator, 
  MapPin, 
  HardHat, 
  Settings as SettingsIcon, 
  ShieldAlert, 
  HelpCircle,
  LogOut,
  Menu
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { useState } from "react";
import { cn } from "@/lib/utils";
import wincoLogoUrl from "../assets/brand/winco-logo.png";

export function Layout({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const [location] = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navGroups = [
    {
      label: "Workspace",
      items: [
        { name: "Dashboard", href: "/", icon: LayoutDashboard },
        { name: "Quotes", href: "/quotes", icon: FileText },
      ],
    },
    {
      label: "Administration",
      items: [
        { name: "Rates & Pricing", href: "/rates", icon: Calculator, roles: ["Administrator", "Estimator"] },
        { name: "Union Locals", href: "/locals", icon: MapPin, roles: ["Administrator", "Estimator"] },
        { name: "Lineman Rates", href: "/lineman", icon: HardHat, roles: ["Administrator", "Estimator"] },
        { name: "Admin Console", href: "/admin", icon: ShieldAlert, roles: ["Administrator"] },
        { name: "Help", href: "/help", icon: HelpCircle },
      ],
    },
  ];

  const visibleGroups = navGroups
    .map((group) => ({
      ...group,
      items: group.items.filter(item => !item.roles || (user && item.roles.includes(user.role))),
    }))
    .filter((group) => group.items.length > 0);

  return (
    <div className="flex h-screen bg-gray-50 overflow-hidden">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex flex-col w-64 bg-sidebar text-sidebar-foreground border-r border-sidebar-border shadow-xl z-10">
        <div className="h-16 flex items-center px-6 border-b border-sidebar-border bg-sidebar shrink-0">
          <img src={wincoLogoUrl} alt="Winco Powerline Services" className="h-8 object-contain" />
        </div>
        <div className="flex-1 overflow-y-auto py-4 px-3 space-y-6">
          {visibleGroups.map((group) => (
            <div key={group.label} className="space-y-1">
              <p className="px-3 mb-1 text-xs font-semibold uppercase tracking-wider text-sidebar-foreground/40">
                {group.label}
              </p>
              {group.items.map((item) => {
                const isActive = location === item.href || (item.href !== "/" && location.startsWith(item.href));
                return (
                  <Link key={item.name} href={item.href}>
                    <div
                      className={cn(
                        "flex items-center px-3 py-2 text-sm font-medium rounded-md cursor-pointer transition-colors group",
                        isActive
                          ? "bg-sidebar-primary text-sidebar-primary-foreground shadow-sm"
                          : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                      )}
                    >
                      <item.icon className={cn("mr-3 h-5 w-5 shrink-0", isActive ? "text-sidebar-primary-foreground" : "text-sidebar-foreground/60 group-hover:text-sidebar-accent-foreground")} />
                      {item.name}
                    </div>
                  </Link>
                );
              })}
            </div>
          ))}
        </div>
        <div className="p-4 border-t border-sidebar-border bg-sidebar-accent/10">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <div className="flex items-center w-full p-2 rounded-md hover:bg-sidebar-accent cursor-pointer transition-colors">
                <Avatar className="h-8 w-8 mr-3 border border-sidebar-border">
                  <AvatarFallback className="bg-sidebar text-sidebar-foreground">
                    {user?.name.charAt(0).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate text-sidebar-foreground">{user?.name}</p>
                  <p className="text-xs truncate text-sidebar-foreground/60">{user?.role}</p>
                </div>
              </div>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel>My Account</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link href="/settings" className="cursor-pointer">
                  <SettingsIcon className="mr-2 h-4 w-4" />
                  <span>Settings</span>
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => logout()} className="text-destructive focus:bg-destructive/10 cursor-pointer">
                <LogOut className="mr-2 h-4 w-4" />
                <span>Log out</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </aside>

      {/* Mobile Sidebar & Header */}
      <div className="flex-1 flex flex-col w-0 overflow-hidden">
        <header className="md:hidden h-16 flex items-center justify-between px-4 bg-sidebar border-b border-sidebar-border text-sidebar-foreground shrink-0 z-20 shadow-md">
          <img src={wincoLogoUrl} alt="Winco Powerline Services" className="h-6 object-contain" />
          <Button variant="ghost" size="icon" className="text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground" onClick={() => setMobileMenuOpen(!mobileMenuOpen)}>
            <Menu className="h-6 w-6" />
          </Button>
        </header>

        {mobileMenuOpen && (
          <div className="md:hidden fixed inset-0 z-50 flex">
            <div className="fixed inset-0 bg-black/50" onClick={() => setMobileMenuOpen(false)} />
            <div className="relative flex-1 flex flex-col max-w-xs w-full bg-sidebar">
              <div className="h-16 flex items-center px-4 border-b border-sidebar-border shrink-0">
                <img src={wincoLogoUrl} alt="Winco Powerline Services" className="h-6 object-contain" />
              </div>
              <div className="flex-1 overflow-y-auto py-4 px-2 space-y-6">
                {visibleGroups.map((group) => (
                  <div key={group.label} className="space-y-1">
                    <p className="px-3 mb-1 text-xs font-semibold uppercase tracking-wider text-sidebar-foreground/40">
                      {group.label}
                    </p>
                    {group.items.map((item) => {
                      const isActive = location === item.href || (item.href !== "/" && location.startsWith(item.href));
                      return (
                        <Link key={item.name} href={item.href} onClick={() => setMobileMenuOpen(false)}>
                          <div
                            className={cn(
                              "flex items-center px-3 py-2 text-base font-medium rounded-md cursor-pointer",
                              isActive
                                ? "bg-sidebar-primary text-sidebar-primary-foreground"
                                : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                            )}
                          >
                            <item.icon className="mr-4 h-5 w-5 shrink-0" />
                            {item.name}
                          </div>
                        </Link>
                      );
                    })}
                  </div>
                ))}
              </div>
              <div className="p-4 border-t border-sidebar-border">
                <Button variant="ghost" className="w-full justify-start text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground" onClick={() => { logout(); setMobileMenuOpen(false); }}>
                  <LogOut className="mr-3 h-5 w-5 shrink-0" />
                  Log out
                </Button>
              </div>
            </div>
          </div>
        )}

        <main className="flex-1 relative z-0 overflow-y-auto focus:outline-none bg-background">
          {children}
        </main>
      </div>
    </div>
  );
}
