import { Switch, Route, Router as WouterRouter } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, ProtectedRoute } from "@/lib/auth";
import { Layout } from "@/components/layout";
import NotFound from "@/pages/not-found";
import Login from "@/pages/login";
import Dashboard from "@/pages/dashboard";

import QuotesList from "@/pages/quotes/index";
import NewQuote from "@/pages/quotes/new";
import QuoteWorkspace from "@/pages/quotes/quote-workspace";
import RatesPricing from "@/pages/rates";
import Locals from "@/pages/locals";
import LinemanRates from "@/pages/lineman";
import AdminConsole from "@/pages/admin";
import Settings from "@/pages/settings";
import Help from "@/pages/help";

const queryClient = new QueryClient();

function Router() {
  return (
    <Switch>
      <Route path="/login" component={Login} />
      
      {/* Protected Routes wrapped in Layout */}
      <Route path="/">
        <ProtectedRoute component={() => <Layout><Dashboard /></Layout>} />
      </Route>
      
      {/* Quotes routes — /quotes/new must precede /quotes/:id */}
      <Route path="/quotes/new">
        <ProtectedRoute component={() => <Layout><NewQuote /></Layout>} />
      </Route>
      <Route path="/quotes/:id">
        <ProtectedRoute component={() => <Layout><QuoteWorkspace /></Layout>} />
      </Route>
      <Route path="/quotes">
        <ProtectedRoute component={() => <Layout><QuotesList /></Layout>} />
      </Route>
      
      <Route path="/rates">
        <ProtectedRoute component={() => <Layout><RatesPricing /></Layout>} allowedRoles={["Administrator", "Estimator"]} />
      </Route>
      
      <Route path="/locals">
        <ProtectedRoute component={() => <Layout><Locals /></Layout>} allowedRoles={["Administrator", "Estimator"]} />
      </Route>
      
      <Route path="/lineman">
        <ProtectedRoute component={() => <Layout><LinemanRates /></Layout>} allowedRoles={["Administrator", "Estimator"]} />
      </Route>
      
      <Route path="/admin">
        <ProtectedRoute component={() => <Layout><AdminConsole /></Layout>} allowedRoles={["Administrator"]} />
      </Route>
      
      <Route path="/settings">
        <ProtectedRoute component={() => <Layout><Settings /></Layout>} />
      </Route>
      
      <Route path="/help">
        <ProtectedRoute component={() => <Layout><Help /></Layout>} />
      </Route>

      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
          <AuthProvider>
            <Router />
            <Toaster />
          </AuthProvider>
        </WouterRouter>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
