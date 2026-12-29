-- Totals for a cart.
module Cart (Item (..), total) where

import Data.List (foldl')

data Item = Item {name :: String, price :: Double}

total :: [Item] -> Double
total items
  | s > 100 = s * 0.9
  | otherwise = s
  where
    s = foldl' (+) 0 (map price items)

main :: IO ()
main = putStrLn ("Total: " ++ show (total [Item "pen" 1.5]))
