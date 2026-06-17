import { useState, useRef } from "react";
import type { QuoteCustomer } from "@workspace/api-client-react";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandGroup,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { ChevronsUpDown } from "lucide-react";

function customerKey(c: QuoteCustomer) {
  return JSON.stringify([
    c.customer,
    c.contactName,
    c.contactEmail,
    c.contactPhone,
  ]);
}

export function CustomerAutocomplete({
  value,
  onChange,
  customers,
  onSelectCustomer,
  placeholder = "e.g. Pacific Gas & Electric",
}: {
  value: string;
  onChange: (val: string) => void;
  customers: QuoteCustomer[];
  onSelectCustomer: (c: QuoteCustomer) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = customers.filter((c) =>
    c.customer.toLowerCase().includes(value.toLowerCase()),
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <div className="relative">
          <Input
            ref={inputRef}
            placeholder={placeholder}
            value={value}
            onChange={(e) => {
              onChange(e.target.value);
              if (!open) setOpen(true);
            }}
            onFocus={() => {
              if (customers.length > 0) setOpen(true);
            }}
            autoComplete="off"
            className="pr-8"
          />
          {customers.length > 0 && (
            <ChevronsUpDown className="absolute right-2 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
          )}
        </div>
      </PopoverTrigger>
      {filtered.length > 0 && (
        <PopoverContent
          className="p-0 w-[var(--radix-popover-trigger-width)]"
          onOpenAutoFocus={(e) => e.preventDefault()}
          align="start"
        >
          <Command shouldFilter={false}>
            <CommandList>
              <CommandGroup>
                {filtered.map((c) => (
                  <CommandItem
                    key={customerKey(c)}
                    value={customerKey(c)}
                    onSelect={() => {
                      onSelectCustomer(c);
                      setOpen(false);
                      inputRef.current?.blur();
                    }}
                    className="cursor-pointer flex flex-col items-start gap-0.5 py-2"
                  >
                    <span className="font-medium">{c.customer}</span>
                    {c.contactName && (
                      <span className="text-muted-foreground text-xs">
                        {c.contactName}
                        {c.contactEmail ? ` · ${c.contactEmail}` : ""}
                      </span>
                    )}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      )}
    </Popover>
  );
}
