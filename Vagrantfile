# -*- mode: ruby -*-
# Dos nodos (VirtualBox) en una red solo-anfitrión 192.168.56.0/24.
# Los nodos se encuentran por NOMBRE (nodoa / nodob): provision.sh escribe /etc/hosts.
NODOS = {
  "nodoa" => { ip: "192.168.56.10", peer: "nodob" },
  "nodob" => { ip: "192.168.56.11", peer: "nodoa" },
}

Vagrant.configure("2") do |config|
  config.vm.box = "ubuntu/jammy64"          # Ubuntu Server 22.04 LTS (caja oficial de Canonical)
  config.vm.box_check_update = false

  NODOS.each do |nombre, c|
    config.vm.define nombre do |n|
      n.vm.hostname = nombre
      # Adaptador 1: NAT (lo crea Vagrant: SSH e Internet para apt/STUN).
      # Adaptador 2: red solo-anfitrión -> comunicación nodo<->nodo y anfitrión<->nodo.
      n.vm.network "private_network", ip: c[:ip]
      n.vm.provider "virtualbox" do |vb|
        vb.name   = "mensajero-#{nombre}"
        vb.memory = 1024
        vb.cpus   = 1
      end
      n.vm.provision "shell", path: "provision/provision.sh", env: {
        "NODE_NAME" => nombre, "PEER_HOST" => c[:peer],
        "IP_A" => NODOS["nodoa"][:ip], "IP_B" => NODOS["nodob"][:ip],
      }
    end
  end
end
