(* Totals for a cart. *)
type item = { name : string; price : float }

let total items =
  let sum = List.fold_left (fun acc item -> acc +. item.price) 0.0 items in
  if sum > 100.0 then sum *. 0.9 else sum

let () =
  let items = [ { name = "pen"; price = 1.5 } ] in
  Printf.printf "Total: %.2f\n" (total items)
