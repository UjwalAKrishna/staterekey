# Applied in CI to produce a real state. Every value is generated on the runner and thrown away.
terraform {
  required_providers {
    local  = { source = "hashicorp/local", version = "2.5.3" }
    null   = { source = "hashicorp/null", version = "3.2.4" }
    random = { source = "hashicorp/random", version = "3.7.2" }
    tls    = { source = "hashicorp/tls", version = "4.1.0" }
  }
}

resource "random_password" "db" {
  for_each = toset(["orders", "billing"])
  length   = 32
  special  = false
}

resource "tls_private_key" "deploy" {
  algorithm = "ED25519"
}

resource "local_sensitive_file" "env" {
  filename = "${path.module}/generated.env"
  content  = "DB_PASSWORD=${random_password.db["orders"].result}"
}

resource "null_resource" "release" {
  triggers = {
    database_url = nonsensitive("postgres://app:${random_password.db["billing"].result}@db.example.com/app")
    region       = "eu-west-1"
  }
}

output "db_password" {
  value     = random_password.db["orders"].result
  sensitive = true
}

output "region" {
  value = "eu-west-1"
}
