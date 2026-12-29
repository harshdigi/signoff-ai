(* Totals for a cart. *)
type item = { name : string; price : float }

(** [total items] is the sum of the prices, a tenth off above 100. *)
val total : item list -> float
