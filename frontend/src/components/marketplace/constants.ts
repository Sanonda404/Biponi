import { ShoppingBasket, Tractor, Truck } from "lucide-react";

export const roleInfo = {
  farmer: { label: "Farmer", icon: Tractor, id: "F001" },
  buyer: { label: "Buyer", icon: ShoppingBasket, id: "B001" },
  driver: { label: "Driver", icon: Truck, id: "D001" },
} as const;