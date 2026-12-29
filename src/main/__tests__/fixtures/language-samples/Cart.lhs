Totals for a cart, written as a literate program. This line is prose.

> module Cart where
>
> data Item = Item {name :: String, price :: Double}
>
> total :: [Item] -> Double
> total items = if s > 100 then s * 0.9 else s
>   where s = sum (map price items)

The total takes a tenth off above a hundred.
