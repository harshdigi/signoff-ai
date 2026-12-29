# Totals for a cart.
defmodule Shop.Cart do
  @discount 0.9

  defstruct items: []

  def total(%__MODULE__{items: items}) do
    sum = items |> Enum.map(& &1.price) |> Enum.sum()
    if sum > 100, do: sum * @discount, else: sum
  end

  def label(cart), do: "Total: #{total(cart)}"
end
