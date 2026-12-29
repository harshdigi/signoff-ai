# A shell for the shop.
{ pkgs ? import <nixpkgs> { } }:

let
  discount = 0.9;
  tools = with pkgs; [ ruby nodejs ];
in
pkgs.mkShell {
  name = "shop-${toString discount}";
  buildInputs = tools ++ [ pkgs.git ];
  shellHook = ''
    echo "Total over 100 gets ${toString discount}"
  '';
}
